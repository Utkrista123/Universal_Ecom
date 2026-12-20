import { describe, expect, it } from 'vitest';
import {
  addDomainSchema,
  auditListSchema,
  createStoreSchema,
  normalizeDomainHost,
  RESERVED_STORE_SLUGS,
} from './platform-admin.schemas.js';

describe('platform admin input schemas', () => {
  const store = {
    slug: 'shop-123',
    name: 'Shop',
    currency: 'NPR',
    timezone: 'Asia/Kathmandu',
    defaultLocale: 'en',
    keyName: 'Primary',
  };
  it('accepts the allowlisted store settings and rejects reserved or unsupported values', () => {
    expect(createStoreSchema.parse(store).slug).toBe('shop-123');
    for (const slug of RESERVED_STORE_SLUGS)
      expect(createStoreSchema.safeParse({ ...store, slug }).success).toBe(false);
    expect(createStoreSchema.safeParse({ ...store, currency: 'CAD' }).success).toBe(false);
    expect(createStoreSchema.safeParse({ ...store, timezone: 'Mars/Olympus' }).success).toBe(false);
    expect(createStoreSchema.safeParse({ ...store, defaultLocale: 'fr' }).success).toBe(false);
    expect(createStoreSchema.safeParse({ ...store, unknown: true }).success).toBe(false);
  });

  it('normalizes ASCII hosts and rejects schemes, ports, paths, and IDNA input', () => {
    expect(normalizeDomainHost('  SHOP.Example.COM ')).toBe('shop.example.com');
    for (const host of [
      'https://shop.example',
      'shop.example:443',
      'shop.example/path',
      'café.example',
    ]) {
      expect(addDomainSchema.safeParse({ host }).success).toBe(false);
    }
  });

  it('rejects malformed audit cursors and reversed date ranges', () => {
    expect(auditListSchema.safeParse({ cursor: 'not-base64-json' }).success).toBe(false);
    expect(
      auditListSchema.safeParse({
        from: '2026-02-01T00:00:00.000Z',
        to: '2026-01-01T00:00:00.000Z',
      }).success,
    ).toBe(false);
    expect(auditListSchema.safeParse({ limit: 101 }).success).toBe(false);
  });
});
