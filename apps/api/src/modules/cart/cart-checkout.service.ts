import { Injectable, ConflictException, NotFoundException } from '@nestjs/common';
import { AuthContextService } from '../../common/tenancy/auth-context.service.js';
import {
  TenantDbService,
  type TenantDbTransactionClient,
} from '../../infra/database/tenant-db.service.js';
import { hashCartToken } from './cart-token.js';
import { MAX_LINES, MAX_QUANTITY } from './cart.schemas.js';

export interface CheckoutCart {
  id: string;
  customerId: string | null;
  currency: string;
  status: 'ACTIVE' | 'CONVERTED' | 'EXPIRED';
  expiresAt: Date;
}
export interface CheckoutCartItem {
  variantId: string;
  quantity: number;
}
const missing = () => new NotFoundException('Cart not found', { errorCode: 'CART_NOT_FOUND' });
@Injectable()
export class CartCheckoutService {
  constructor(
    private readonly db: TenantDbService,
    private readonly auth: AuthContextService,
  ) {}
  private owners() {
    const customerId = this.auth.currentCustomer()?.customerId;
    return customerId ? [{ customerId: null }, { customerId }] : [{ customerId: null }];
  }
  async resolveForCheckout(
    cartToken: string,
    tx?: TenantDbTransactionClient,
  ): Promise<CheckoutCart> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(cartToken)) throw missing();
    const cart = await (tx ?? this.db.db).cart.findFirst({
      where: { tokenHash: hashCartToken(cartToken), OR: this.owners() },
      select: { id: true, customerId: true, currency: true, status: true, expiresAt: true },
    });
    if (
      !cart ||
      cart.status === 'EXPIRED' ||
      (cart.status === 'ACTIVE' && cart.expiresAt.getTime() <= Date.now())
    )
      throw missing();
    return cart;
  }
  async claimForCheckout(cartId: string, tx: TenantDbTransactionClient): Promise<void> {
    const now = new Date();
    const where = { id: cartId, OR: this.owners() };
    const result = await tx.cart.updateMany({
      where: { ...where, status: 'ACTIVE', expiresAt: { gt: now } },
      data: { status: 'CONVERTED', convertedAt: now },
    });
    if (result.count === 1) return;
    const cart = await tx.cart.findFirst({ where, select: { status: true } });
    if (cart?.status === 'CONVERTED')
      throw new ConflictException('Already checked out', { errorCode: 'CART_ALREADY_CHECKED_OUT' });
    throw missing();
  }
  async getCheckoutItems(
    cartId: string,
    tx: TenantDbTransactionClient,
  ): Promise<CheckoutCartItem[]> {
    const lines = await tx.cartItem.findMany({
      where: { cartId },
      orderBy: { variantId: 'asc' },
      select: { variantId: true, quantity: true },
      take: MAX_LINES + 1,
    });
    if (!lines.length) throw new ConflictException('Empty cart', { errorCode: 'CART_EMPTY' });
    if (lines.length > MAX_LINES)
      throw new ConflictException('Too many lines', { errorCode: 'CART_LINE_LIMIT' });
    if (lines.some((l) => l.quantity < 1 || l.quantity > MAX_QUANTITY))
      throw new ConflictException('Invalid quantity', { errorCode: 'CART_QUANTITY_LIMIT' });
    return lines;
  }
}
