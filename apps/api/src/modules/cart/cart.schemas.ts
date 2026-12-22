import { z } from 'zod';

export const MAX_QUANTITY = 10;
export const MAX_LINES = 20;
export const emptyQuery = z.strictObject({});
export const emptyBody = z.strictObject({}).optional();
export const itemParams = z.strictObject({ itemId: z.uuid().toLowerCase() });
export const quantityBody = z.strictObject({ quantity: z.number().int().min(1).max(MAX_QUANTITY) });
export const addBody = quantityBody.extend({ variantId: z.uuid().toLowerCase() });
const money = z.strictObject({ amount: z.number().int().nonnegative(), currency: z.string() });
const item = z.strictObject({
  id: z.uuid(),
  variantId: z.uuid(),
  quantity: z.number().int().positive(),
  productTitle: z.string(),
  productSlug: z.string(),
  variantTitle: z.string(),
  sku: z.string(),
  imageUrl: z.string().nullable(),
  unitPrice: money,
  lineTotal: money,
  issue: z.enum(['UNAVAILABLE', 'OUT_OF_STOCK', 'INSUFFICIENT_STOCK']).nullable(),
});
export const cartResponse = z.strictObject({
  id: z.uuid(),
  expiresAt: z.iso.datetime(),
  currency: z.string(),
  items: z.array(item),
  totals: z.strictObject({ subtotal: money, shipping: money, tax: money, total: money }),
  amountToFreeShipping: money.nullable(),
  canCheckout: z.boolean(),
});
export const createdResponse = cartResponse.extend({ cartToken: z.string().length(43) });
export const errorSchema = z.strictObject({
  error: z.strictObject({
    code: z.string(),
    message: z.string(),
    requestId: z.string(),
    details: z.array(z.unknown()).optional(),
  }),
});
