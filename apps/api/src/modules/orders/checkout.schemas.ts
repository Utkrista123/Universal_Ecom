import { z } from 'zod';
import { lineIssue } from '../../common/purchasing-error.js';
const text = (max: number) => z.string().trim().min(1).max(max);
const contact = z.strictObject({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  name: text(120),
  phone: text(20)
    .min(7)
    .regex(/^(?=.*[0-9])[0-9+ -]+$/),
});
const address = z.strictObject({
  line1: text(200),
  line2: text(200).optional(),
  city: text(100),
  district: text(100).optional(),
  province: text(100).optional(),
  postalCode: text(20).optional(),
  countryCode: z
    .string()
    .trim()
    .regex(/^[a-zA-Z]{2}$/)
    .toUpperCase(),
});
export const checkoutBody = z.strictObject({
  contact,
  shippingAddress: address,
  paymentMethod: z.literal('CASH_ON_DELIVERY'),
  customerNote: z.string().trim().max(500).optional(),
});
export type CheckoutBody = z.output<typeof checkoutBody>;
export const keySchema = z.string().regex(/^[A-Za-z0-9_:.-]{8,128}$/);
export const noQuery = z.strictObject({});
const money = z.strictObject({ amount: z.number().int().nonnegative(), currency: z.string() });
const item = z.strictObject({
  productTitle: z.string(),
  variantTitle: z.string(),
  sku: z.string(),
  imageUrl: z.string().nullable(),
  unitPrice: money,
  quantity: z.number().int().positive(),
  lineTotal: money,
});
export const receipt = z.strictObject({
  id: z.uuid(),
  orderNumber: z.number().int(),
  placedAt: z.iso.datetime(),
  paymentMethod: z.literal('CASH_ON_DELIVERY'),
  paymentStatus: z.literal('UNPAID'),
  fulfilmentStatus: z.literal('PENDING'),
  currency: z.string(),
  items: z.array(item),
  totals: z.strictObject({ subtotal: money, shipping: money, tax: money, total: money }),
  contact,
  shippingAddress: address.extend({
    line2: z.string().nullable(),
    district: z.string().nullable(),
    province: z.string().nullable(),
    postalCode: z.string().nullable(),
  }),
  customerNote: z.string().nullable(),
  confirmationToken: z.string().length(43),
});
export const checkoutError = z.strictObject({
  error: z.strictObject({
    code: z.string(),
    message: z.string(),
    requestId: z.string(),
    details: z
      .array(z.union([lineIssue, z.strictObject({ path: z.string(), message: z.string() })]))
      .optional(),
  }),
});
