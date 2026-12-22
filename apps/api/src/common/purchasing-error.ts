import { ConflictException } from '@nestjs/common';
import { z } from 'zod';
export const lineIssue = z.strictObject({
  variantId: z.uuid(),
  productTitle: z.string(),
  issue: z.enum(['UNAVAILABLE', 'OUT_OF_STOCK', 'INSUFFICIENT_STOCK']),
});
export type LineIssue = z.infer<typeof lineIssue>;
export class PurchasingError extends ConflictException {
  constructor(readonly details: LineIssue[]) {
    super('Some items are unavailable.', { errorCode: details[0]!.issue });
  }
}
