import { createHmac, timingSafeEqual } from 'node:crypto';
export function confirmationToken(secret: string, storeId: string, orderId: string) {
  return createHmac('sha256', secret)
    .update('order-confirmation:' + storeId + ':' + orderId)
    .digest('base64url');
}
export function verifyConfirmationToken(
  secret: string,
  storeId: string,
  orderId: string,
  token: string,
) {
  return (
    /^[A-Za-z0-9_-]{43}$/.test(token) &&
    timingSafeEqual(Buffer.from(token), Buffer.from(confirmationToken(secret, storeId, orderId)))
  );
}
