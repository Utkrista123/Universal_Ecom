import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AuthContextService } from '../../common/tenancy/auth-context.service.js';
import { TenantContextService } from '../../common/tenancy/tenant-context.js';
import { money } from '../../common/money.js';
import { AppConfigService } from '../../config/config.service.js';
import type { OrderWhereInput } from '../../infra/database/db-types.js';
import {
  TenantDbService,
  type TenantDbTransactionClient,
} from '../../infra/database/tenant-db.service.js';
import { decodeOrderCursor, encodeOrderCursor, InvalidOrderCursor } from './order-cursor.js';
import { verifyConfirmationToken } from './order-confirmation.js';
import { orderResponse } from './order-response.js';
import {
  customerOrder,
  customerOrderPage,
  liveOrder,
  staffOrder,
  staffOrderPage,
  type CustomerOrderResponse,
  type CustomerOrderPage,
  type LiveOrderResponse,
  type StaffOrderResponse,
  type StaffOrderPage,
  type OrderListQuery,
  type StaffOrderListQuery,
} from './order-read.schemas.js';

export const orderNotFound = () =>
  new NotFoundException('Order not found', { errorCode: 'ORDER_NOT_FOUND' });

@Injectable()
export class OrderReadService {
  constructor(
    private readonly db: TenantDbService,
    private readonly auth: AuthContextService,
    private readonly tenant: TenantContextService,
    private readonly config: AppConfigService,
  ) {}

  async listCustomer(query: OrderListQuery): Promise<CustomerOrderPage> {
    const customerId = this.auth.requireCustomer().customerId;
    return customerOrderPage.parse(
      await this.list(query, { customerId }, `customer:${customerId}`, false),
    );
  }

  async listStaff(query: StaffOrderListQuery): Promise<StaffOrderPage> {
    this.auth.requireStaff();
    const where: OrderWhereInput = {
      fulfilmentStatus: query.fulfilmentStatus,
      paymentStatus: query.paymentStatus,
    };
    if (query.q) {
      if (/^\d+$/.test(query.q)) {
        const number = Number(query.q);
        // Out-of-range order numbers cannot match PostgreSQL Int values.
        where.orderNumber = Number.isSafeInteger(number) && number <= 2147483647 ? number : -1;
      } else {
        // Prisma's startsWith uses LIKE; treat search text as a literal prefix.
        const prefix = query.q.toLowerCase().replace(/[\\%_]/g, '\\$&');
        where.contactEmail = { startsWith: prefix };
      }
    }
    const scope = JSON.stringify([
      'staff',
      query.fulfilmentStatus ?? null,
      query.paymentStatus ?? null,
      query.q?.toLowerCase() ?? null,
    ]);
    return staffOrderPage.parse(await this.list(query, where, scope, true));
  }

  private async list(
    query: OrderListQuery,
    where: OrderWhereInput,
    audience: string,
    staff: boolean,
  ) {
    const secret = this.config.settings.ORDER_CONFIRMATION_SECRET;
    const scope = `${this.tenant.requireStore().id}:${audience}`;
    let cursor;
    try {
      cursor = decodeOrderCursor(query.cursor, secret, scope);
    } catch (error) {
      if (error instanceof InvalidOrderCursor)
        throw new BadRequestException('Invalid cursor', { errorCode: 'INVALID_CURSOR' });
      throw error;
    }
    const rows = await this.db.db.order.findMany({
      where: cursor ? { AND: [where, { id: { not: cursor.id } }] } : where,
      // Compare against the database timestamp, preserving TIMESTAMPTZ(6) precision.
      // Excluding the anchor makes this createdAt < c OR (createdAt = c AND id > cursor.id).
      // Unlike skip: 1, this does not drop a row when the anchor stops matching a status filter.
      ...(cursor
        ? {
            cursor: { storeId_id: { storeId: this.tenant.requireStore().id, id: cursor.id } },
          }
        : {}),
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: query.limit + 1,
      select: {
        id: true,
        orderNumber: true,
        createdAt: true,
        placedAt: true,
        paymentStatus: true,
        fulfilmentStatus: true,
        totalAmount: true,
        currency: true,
        contactName: staff,
        contactEmail: staff,
        orderItems: { select: { quantity: true } },
      },
    });
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    return {
      items: page.map((o) => ({
        id: o.id,
        orderNumber: o.orderNumber,
        placedAt: o.placedAt.toISOString(),
        paymentStatus: o.paymentStatus,
        fulfilmentStatus: o.fulfilmentStatus,
        total: money(o.totalAmount, o.currency),
        itemCount: o.orderItems.reduce((sum, item) => sum + item.quantity, 0),
        ...(staff ? { contactName: o.contactName, contactEmail: o.contactEmail } : {}),
      })),
      nextCursor: rows.length > query.limit && last ? encodeOrderCursor(last, secret, scope) : null,
    };
  }

  async getCustomer(orderId: string): Promise<CustomerOrderResponse> {
    const customerId = this.auth.requireCustomer().customerId;
    const order = await this.load(this.db.db, { id: orderId, customerId });
    return customerOrder.parse({
      ...orderResponse(order),
      timeline: order.orderEvents.map((e) => ({
        toFulfilmentStatus: e.toFulfilmentStatus,
        createdAt: e.createdAt.toISOString(),
      })),
    });
  }

  async getGuest(orderId: string, token: string | undefined): Promise<LiveOrderResponse> {
    const order = await this.db.db.order.findFirst({
      where: { id: orderId },
      include: { orderItems: { orderBy: [{ variantId: 'asc' }, { id: 'asc' }] } },
    });
    if (
      !order ||
      !verifyConfirmationToken(
        this.config.settings.ORDER_CONFIRMATION_SECRET,
        this.tenant.requireStore().id,
        order.id,
        token ?? '',
      )
    )
      throw orderNotFound();
    return liveOrder.parse(orderResponse(order));
  }

  async getStaff(
    orderId: string,
    tx: TenantDbTransactionClient = this.db.db,
  ): Promise<StaffOrderResponse> {
    this.auth.requireStaff();
    const order = await this.load(tx, { id: orderId });
    return staffOrder.parse({
      ...orderResponse(order),
      timeline: order.orderEvents.map((e) => ({
        type: e.type,
        fromFulfilmentStatus: e.fromFulfilmentStatus,
        toFulfilmentStatus: e.toFulfilmentStatus,
        actorType: e.actorType,
        note: e.note,
        createdAt: e.createdAt.toISOString(),
      })),
    });
  }

  private async load(tx: TenantDbTransactionClient, where: OrderWhereInput) {
    const order = await tx.order.findFirst({
      where,
      include: {
        orderItems: { orderBy: [{ variantId: 'asc' }, { id: 'asc' }] },
        orderEvents: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
      },
    });
    if (!order) throw orderNotFound();
    return order;
  }
}
