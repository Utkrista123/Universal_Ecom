import { z } from 'zod';
import { receipt } from './checkout.schemas.js';
import { FULFILMENT_STATUSES } from './order-state-machine.js';

export const paymentStatus = z.enum(['UNPAID', 'PAID', 'REFUNDED']);
export const fulfilmentStatus = z.enum(FULFILMENT_STATUSES);
export const orderParams = z.strictObject({ orderId: z.uuid() });
export const orderListQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  // The cursor decoder owns validation so every invalid cursor gets INVALID_CURSOR.
  cursor: z.unknown().meta({ type: 'string', maxLength: 512 }).optional(),
});
export const staffOrderListQuery = orderListQuery.extend({
  fulfilmentStatus: fulfilmentStatus.optional(),
  paymentStatus: paymentStatus.optional(),
  q: z.string().trim().min(1).max(254).optional(),
});
export const fulfilmentBody = z.strictObject({
  status: fulfilmentStatus,
  note: z.string().trim().max(500).optional(),
});
export type OrderListQuery = z.output<typeof orderListQuery>;
export type StaffOrderListQuery = z.output<typeof staffOrderListQuery>;
export type FulfilmentBody = z.output<typeof fulfilmentBody>;
export const liveOrder = receipt.omit({ confirmationToken: true }).extend({
  paymentStatus,
  fulfilmentStatus,
});
export const customerOrder = liveOrder.extend({
  timeline: z.array(
    z.strictObject({
      toFulfilmentStatus: fulfilmentStatus.nullable(),
      createdAt: z.iso.datetime(),
    }),
  ),
});
export const staffOrder = liveOrder.extend({
  timeline: z.array(
    z.strictObject({
      type: z.enum(['PLACED', 'STATUS_CHANGED']),
      fromFulfilmentStatus: fulfilmentStatus.nullable(),
      toFulfilmentStatus: fulfilmentStatus.nullable(),
      actorType: z.enum(['CUSTOMER', 'STAFF', 'SYSTEM']),
      note: z.string().nullable(),
      createdAt: z.iso.datetime(),
    }),
  ),
});
const summary = z.strictObject({
  id: z.uuid(),
  orderNumber: z.number().int(),
  placedAt: z.iso.datetime(),
  paymentStatus,
  fulfilmentStatus,
  total: z.strictObject({ amount: z.number().int().nonnegative(), currency: z.string() }),
  itemCount: z.number().int().nonnegative().describe('Total units, the sum of line quantities.'),
});
export const customerOrderPage = z.strictObject({
  items: z.array(summary),
  nextCursor: z.string().nullable(),
});
export const staffOrderPage = customerOrderPage.extend({
  items: z.array(summary.extend({ contactName: z.string(), contactEmail: z.string() })),
});

export type LiveOrderResponse = z.output<typeof liveOrder>;
export type CustomerOrderResponse = z.output<typeof customerOrder>;
export type StaffOrderResponse = z.output<typeof staffOrder>;
export type CustomerOrderPage = z.output<typeof customerOrderPage>;
export type StaffOrderPage = z.output<typeof staffOrderPage>;
