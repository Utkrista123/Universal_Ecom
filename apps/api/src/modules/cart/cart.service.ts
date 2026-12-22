import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  TenantDbService,
  type TenantDbTransactionClient,
} from '../../infra/database/tenant-db.service.js';
import { AuthContextService } from '../../common/tenancy/auth-context.service.js';
import { TenantContextService } from '../../common/tenancy/tenant-context.js';
import { money } from '../../common/money.js';
import {
  CatalogPurchasingService,
  type PurchasingVariant,
} from '../catalog/catalog-purchasing.service.js';
import { cartResponse, createdResponse, MAX_LINES, MAX_QUANTITY } from './cart.schemas.js';
import { hashCartToken, newCartToken } from './cart-token.js';
import { calculateCartTotals } from './cart-totals.js';

type Mutation =
  | { kind: 'add'; variantId: string; quantity: number }
  | { kind: 'set'; itemId: string; quantity: number }
  | { kind: 'remove'; itemId: string };
type Line = { id: string; variantId: string; quantity: number };
type Cart = { id: string; expiresAt: Date; cartItems: Line[] };
const select = {
  id: true,
  expiresAt: true,
  cartItems: {
    orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }],
    select: { id: true, variantId: true, quantity: true },
  },
};
const expiry = () => new Date(Date.now() + 14 * 86400000);
function missingCart() {
  return new NotFoundException('Cart not found.', { errorCode: 'CART_NOT_FOUND' });
}
function issue(variant: PurchasingVariant | undefined, quantity: number) {
  if (!variant?.purchasable) return 'UNAVAILABLE';
  if (!variant.trackStock) return null;
  if (!variant.quantityOnHand) return 'OUT_OF_STOCK';
  return variant.quantityOnHand < quantity ? 'INSUFFICIENT_STOCK' : null;
}

@Injectable()
export class CartService {
  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly context: TenantContextService,
    private readonly auth: AuthContextService,
    private readonly catalog: CatalogPurchasingService,
  ) {}

  async create() {
    const cartToken = newCartToken();
    const store = this.context.requireStore();
    const cart = await this.tenantDb.db.cart.create({
      data: {
        storeId: store.id,
        customerId: this.auth.currentCustomer()?.customerId ?? null,
        currency: store.currency,
        tokenHash: hashCartToken(cartToken),
        expiresAt: expiry(),
      },
      select,
    });
    return createdResponse.parse({ ...this.present(cart, new Map(), false), cartToken });
  }

  private access(token: string | undefined) {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw missingCart();
    const customerId = this.auth.currentCustomer()?.customerId;
    return {
      tokenHash: hashCartToken(token),
      status: 'ACTIVE' as const,
      expiresAt: { gt: new Date() },
      OR: customerId ? [{ customerId: null }, { customerId }] : [{ customerId: null }],
    };
  }

  async read(token: string | undefined) {
    const cart = await this.tenantDb.db.cart.findFirst({ where: this.access(token), select });
    if (!cart) throw missingCart();
    const variants = await this.catalog.getVariants(cart.cartItems.map((line) => line.variantId));
    return this.present(cart, variants, false);
  }

  async mutate(token: string | undefined, change: Mutation) {
    const attempt = () => this.tenantDb.transaction((tx) => this.apply(tx, token, change));
    try {
      return await attempt();
    } catch (error) {
      // PostgreSQL aborts the failed transaction. Retry against the winning line in a fresh one.
      if (
        change.kind === 'add' &&
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 'P2002'
      )
        return attempt();
      throw error;
    }
  }

  private async apply(tx: TenantDbTransactionClient, token: string | undefined, change: Mutation) {
    const where = this.access(token);
    // This conditional write serializes all mutations before reading quantities and line count.
    const lock = await tx.cart.updateMany({ where, data: { expiresAt: expiry() } });
    if (lock.count !== 1) throw missingCart();
    const cart = await tx.cart.findFirst({ where, select });
    if (!cart) throw missingCart();
    const lines = cart.cartItems;
    const existing = lines.find((line) =>
      change.kind === 'add' ? line.variantId === change.variantId : line.id === change.itemId,
    );
    if (change.kind !== 'add' && !existing) throw new NotFoundException();
    const ids = lines.map((line) => line.variantId);
    if (change.kind === 'add' && !existing) ids.push(change.variantId);
    const variants = await this.catalog.getVariants(ids, tx);
    if (change.kind === 'remove') {
      await tx.cartItem.delete({ where: { id: change.itemId, cartId: cart.id } });
      cart.cartItems = lines.filter((line) => line.id !== change.itemId);
      return this.present(cart, variants, false);
    }
    const variantId = change.kind === 'add' ? change.variantId : existing!.variantId;
    const quantity =
      change.kind === 'add' ? (existing?.quantity ?? 0) + change.quantity : change.quantity;
    if (quantity > MAX_QUANTITY)
      throw new ConflictException('Quantity limit', { errorCode: 'CART_QUANTITY_LIMIT' });
    if (!existing && lines.length >= MAX_LINES)
      throw new ConflictException('Line limit', { errorCode: 'CART_LINE_LIMIT' });
    const increasing = quantity > (existing?.quantity ?? 0);
    if (increasing) {
      const problem = issue(variants.get(variantId), quantity);
      if (problem) throw new ConflictException('Item unavailable', { errorCode: problem });
    }
    if (existing) {
      await tx.cartItem.update({ where: { id: existing.id, cartId: cart.id }, data: { quantity } });
      existing.quantity = quantity;
    } else {
      const row = await tx.cartItem.create({
        data: { storeId: this.context.requireStore().id, cartId: cart.id, variantId, quantity },
        select: { id: true, variantId: true, quantity: true },
      });
      lines.push(row);
    }
    return this.present(cart, variants, increasing);
  }

  private present(cart: Cart, variants: Map<string, PurchasingVariant>, increasing: boolean) {
    const { currency, settings } = this.context.requireStore();
    const price = (amount: number) => money(amount, currency);
    const items = cart.cartItems.map(({ id, variantId, quantity }) => {
      // The composite foreign key preserves the variant even after deactivation or archive.
      const v = variants.get(variantId);
      if (!v) throw new Error('Missing cart variant');
      return {
        id,
        variantId,
        quantity,
        productTitle: v.productTitle,
        productSlug: v.productSlug,
        variantTitle: v.variantTitle,
        sku: v.sku,
        imageUrl: v.imageUrl,
        unitPrice: price(v.priceAmount),
        lineTotal: price(v.priceAmount * quantity),
        issue: issue(v, quantity),
      };
    });
    const { subtotal, shipping, tax, total, exceedsMaxTotal } = calculateCartTotals(
      items.map((i) => ({ unitPriceAmount: i.unitPrice.amount, quantity: i.quantity })),
      settings,
    );
    if (increasing && exceedsMaxTotal)
      throw new ConflictException('Cart total exceeds limit', { errorCode: 'CART_TOTAL_EXCEEDED' });
    const threshold = settings.freeShippingThreshold;
    return cartResponse.parse({
      id: cart.id,
      expiresAt: cart.expiresAt.toISOString(),
      currency,
      items,
      totals: {
        subtotal: price(subtotal),
        shipping: price(shipping),
        tax: price(tax),
        total: price(total),
      },
      amountToFreeShipping:
        threshold !== null && subtotal < threshold ? price(threshold - subtotal) : null,
      canCheckout:
        items.length > 0 && !exceedsMaxTotal && items.every((item) => item.issue === null),
    });
  }
}
