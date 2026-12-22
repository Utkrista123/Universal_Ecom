import {
  BadRequestException,
  ConflictException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AuthContextService } from '../../common/tenancy/auth-context.service.js';
import { TenantContextService } from '../../common/tenancy/tenant-context.js';
import { PurchasingError, type LineIssue } from '../../common/purchasing-error.js';
import { AppConfigService } from '../../config/config.service.js';
import {
  TenantDbService,
  type TenantDbTransactionClient,
} from '../../infra/database/tenant-db.service.js';
import { CartCheckoutService, type CheckoutCart } from '../cart/cart-checkout.service.js';
import { calculateCartTotals } from '../cart/cart-totals.js';
import { CatalogPurchasingService } from '../catalog/catalog-purchasing.service.js';
import { keySchema, type CheckoutBody } from './checkout.schemas.js';
import { keyHash, requestHash } from './checkout-idempotency.js';
import { assertOrderConsistency } from './order-consistency.js';
import { placementReceipt } from './order-response.js';

interface Claim {
  storeId: string;
  cartId: string;
  customerId: string | null;
  keyHash: string;
  requestHash: string;
}
const converted = () =>
  new ConflictException('Cart already checked out', { errorCode: 'CART_ALREADY_CHECKED_OUT' });
@Injectable()
export class CheckoutService {
  constructor(
    private readonly tenant: TenantContextService,
    private readonly auth: AuthContextService,
    private readonly db: TenantDbService,
    private readonly carts: CartCheckoutService,
    private readonly catalog: CatalogPurchasingService,
    private readonly config: AppConfigService,
  ) {}

  async place(token: string | undefined, key: string | undefined, body: CheckoutBody) {
    if (!key)
      throw new BadRequestException('Idempotency key required', {
        errorCode: 'IDEMPOTENCY_KEY_REQUIRED',
      });
    if (!keySchema.safeParse(key).success) throw new BadRequestException();
    const cart = await this.carts.resolveForCheckout(token ?? '');
    const claim: Claim = {
      storeId: this.tenant.requireStore().id,
      customerId: this.auth.currentCustomer()?.customerId ?? null,
      cartId: cart.id,
      keyHash: keyHash(key),
      requestHash: requestHash(cart.id, body),
    };
    const prior = await this.replay(claim);
    if (prior) return prior;
    if (cart.status === 'CONVERTED') throw converted();
    try {
      const result = await this.db.transaction((tx) => this.purchase(tx, claim, cart, body), {
        maxWait: 5000,
        timeout: 15000,
      });
      return { replayed: false, body: result };
    } catch (error) {
      if (
        typeof error !== 'object' ||
        error === null ||
        !('code' in error) ||
        error.code !== 'P2002'
      )
        throw error;
      // PostgreSQL has aborted the transaction. Read the winning commit through the ambient client.
      const winner = await this.replay(claim);
      if (winner) return winner;
      if (await this.db.db.order.findFirst({ where: { cartId: cart.id }, select: { id: true } }))
        throw converted();
      throw error;
    }
  }
  private async replay(claim: Claim) {
    const record = await this.db.db.checkoutIdempotency.findFirst({
      where: { keyHash: claim.keyHash },
    });
    if (!record) return null;
    if (
      record.cartId !== claim.cartId ||
      record.customerId !== claim.customerId ||
      record.requestHash !== claim.requestHash
    )
      throw new ConflictException('Key reused', { errorCode: 'IDEMPOTENCY_KEY_REUSED' });
    if (!record.orderId) throw new ServiceUnavailableException();
    return { replayed: true, body: await this.loadReceipt(this.db.db, record.orderId, claim) };
  }
  private async loadReceipt(tx: TenantDbTransactionClient, id: string, claim: Claim) {
    const order = await tx.order.findFirst({
      where: { id, cartId: claim.cartId, customerId: claim.customerId },
      include: { orderItems: { orderBy: [{ variantId: 'asc' }, { id: 'asc' }] } },
    });
    if (!order) throw new ServiceUnavailableException();
    return placementReceipt(order, this.config.settings.ORDER_CONFIRMATION_SECRET);
  }
  private async purchase(
    tx: TenantDbTransactionClient,
    claim: Claim,
    cart: CheckoutCart,
    body: CheckoutBody,
  ) {
    const { storeId, cartId, customerId } = claim;
    const { currency, settings } = this.tenant.requireStore();
    const reservation = await tx.checkoutIdempotency.create({
      data: { ...claim, orderId: null },
      select: { id: true },
    });
    await this.carts.claimForCheckout(cartId, tx);
    const cartItems = await this.carts.getCheckoutItems(cartId, tx);
    const variants = await this.catalog.getVariants(
      cartItems.map((l) => l.variantId),
      tx,
    );
    const issues: LineIssue[] = [];
    const lines = cartItems.flatMap(({ variantId, quantity }) => {
      const variant = variants.get(variantId);
      if (!variant?.purchasable) {
        issues.push({
          variantId,
          productTitle: variant?.productTitle ?? 'Unavailable product',
          issue: 'UNAVAILABLE',
        });
        return [];
      }
      const { productTitle, variantTitle, sku, imageUrl, priceAmount, trackStock } = variant;
      return [
        {
          variantId,
          quantity,
          productTitle,
          variantTitle,
          sku,
          imageUrl,
          unitPriceAmount: priceAmount,
          lineTotalAmount: priceAmount * quantity,
          taxAmount: 0,
          trackStock,
        },
      ];
    });
    if (issues.length) throw new PurchasingError(issues);
    if (!settings.cashOnDeliveryEnabled)
      throw new ConflictException('COD unavailable', { errorCode: 'PAYMENT_METHOD_UNAVAILABLE' });
    if (cart.currency !== currency)
      throw new ConflictException('Currency mismatch', { errorCode: 'CART_CURRENCY_MISMATCH' });
    const totals = calculateCartTotals(lines, settings);
    if (totals.exceedsMaxTotal)
      throw new ConflictException('Cart total exceeds limit', { errorCode: 'CART_TOTAL_EXCEEDED' });
    await this.catalog.decrementStock(lines, tx);
    const counter = await tx.orderCounter.update({
      where: { storeId },
      data: { lastNumber: { increment: 1 } },
      select: { lastNumber: true },
    });
    const { contact, shippingAddress: a } = body;
    const order = await tx.order.create({
      data: {
        storeId,
        cartId,
        customerId,
        orderNumber: counter.lastNumber,
        contactEmail: contact.email,
        contactName: contact.name,
        contactPhone: contact.phone,
        shippingAddressLine1: a.line1,
        shippingAddressLine2: a.line2 ?? null,
        shippingCity: a.city,
        shippingDistrict: a.district ?? null,
        shippingProvince: a.province ?? null,
        shippingPostalCode: a.postalCode ?? null,
        shippingCountryCode: a.countryCode,
        paymentMethod: body.paymentMethod,
        paymentStatus: 'UNPAID',
        fulfilmentStatus: 'PENDING',
        currency,
        subtotalAmount: totals.subtotal,
        shippingAmount: totals.shipping,
        taxAmount: totals.tax,
        totalAmount: totals.total,
        customerNote: body.customerNote ?? null,
        placedAt: new Date(),
      },
      select: { id: true },
    });
    const orderId = order.id;
    assertOrderConsistency(lines, totals);
    await tx.orderItem.createMany({
      data: lines.map(({ trackStock: _trackStock, ...snapshot }) => ({
        ...snapshot,
        storeId,
        orderId,
      })),
    });
    await tx.orderEvent.create({
      data: {
        storeId,
        orderId,
        type: 'PLACED',
        fromFulfilmentStatus: null,
        toFulfilmentStatus: 'PENDING',
        actorType: 'CUSTOMER',
        actorId: customerId,
      },
    });
    await tx.checkoutIdempotency.update({ where: { id: reservation.id }, data: { orderId } });
    return this.loadReceipt(tx, orderId, claim);
  }
}
