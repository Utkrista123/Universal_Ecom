import { describe, expect, it } from 'vitest';
import { generateStoreKey, hashStoreKey, isWellFormedStoreKey } from './store-key.js';

describe('store keys', () => {
  it('generates unique, well-formed keys from 32 random bytes', () => {
    const first = generateStoreKey();
    const second = generateStoreKey();

    expect(first.key).toMatch(/^pk_[A-Za-z0-9_-]{43}$/);
    expect(isWellFormedStoreKey(first.key)).toBe(true);
    expect(second.key).not.toBe(first.key);
  });

  it('returns the first eleven characters as a display prefix', () => {
    const generated = generateStoreKey();

    expect(generated.prefix).toBe(generated.key.slice(0, 11));
  });

  it('hashes a key deterministically to lowercase SHA-256 hex', () => {
    const key = generateStoreKey().key;

    expect(hashStoreKey(key)).toBe(hashStoreKey(key));
    expect(hashStoreKey(key)).toMatch(/^[a-f0-9]{64}$/);
  });

  it.each([
    '',
    'wrong_prefix_abcdefghijklmnop',
    'pk_has spaces and chars',
    "pk_' OR 1=1 --",
    'pk_' + 'a'.repeat(126),
  ])('rejects malformed key %s', (value) => {
    expect(isWellFormedStoreKey(value)).toBe(false);
  });
});
