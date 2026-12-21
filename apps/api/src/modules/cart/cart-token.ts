import { createHash, randomBytes } from 'node:crypto';
export function newCartToken() {
  return randomBytes(32).toString('base64url');
}
export function hashCartToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}
