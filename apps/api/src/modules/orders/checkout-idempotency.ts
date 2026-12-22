import { createHash } from 'node:crypto';
import type { CheckoutBody } from './checkout.schemas.js';
export const keyHash = (key: string) => createHash('sha256').update(key).digest('hex');
export function requestHash(cartId: string, body: CheckoutBody) {
  const json = JSON.stringify({ cartId, body }, (_key, value: unknown) => {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, Reflect.get(value, k)]),
    );
  });
  return keyHash(json);
}
