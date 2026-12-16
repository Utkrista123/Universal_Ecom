import { createHash, randomBytes } from 'node:crypto';

export interface GeneratedStoreKey {
  key: string;
  prefix: string;
  hash: string;
}

export function generateStoreKey(): GeneratedStoreKey {
  const key = `pk_${randomBytes(32).toString('base64url')}`;

  return { key, prefix: key.slice(0, 11), hash: hashStoreKey(key) };
}

export function hashStoreKey(key: string): string {
  return createHash('sha256').update(key, 'utf8').digest('hex');
}

export function isWellFormedStoreKey(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= 20 &&
    value.length <= 128 &&
    /^pk_[A-Za-z0-9_-]+$/.test(value)
  );
}
