import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppConfigService } from '../../config/config.service.js';
import { generateStoreKey } from './store-key.js';
import type { StoreProfile } from './store-profile.js';
import type { ResolvedStoreKey, StoreResolverRepository } from './store.repository.js';
import { StoreResolverService } from './store-resolver.service.js';

const baseProfile: StoreProfile = {
  id: 'store-id-a',
  slug: 'store-a',
  name: 'Store A',
  status: 'ACTIVE',
  currency: 'NPR',
  timezone: 'Asia/Kathmandu',
  defaultLocale: 'en',
  settings: {
    contactEmail: null,
    contactPhone: null,
    primaryColor: null,
    logoUrl: null,
    supportedLocales: ['en'],
    flatShippingAmount: 0,
    freeShippingThreshold: null,
    cashOnDeliveryEnabled: false,
  },
};

function foundKey(store = baseProfile): ResolvedStoreKey {
  return { keyId: `key-${store.id}`, lastUsedAt: new Date(), store };
}

function createResolver(
  repository: Partial<StoreResolverRepository>,
  settings: { STORE_CACHE_TTL_SECONDS?: number; STORE_CACHE_MAX_ENTRIES?: number } = {},
): StoreResolverService {
  const config = { settings } as AppConfigService;
  return new StoreResolverService(repository as StoreResolverRepository, config);
}

describe('StoreResolverService', () => {
  afterEach(() => vi.useRealTimers());

  it('rejects malformed keys before querying the repository', async () => {
    const repository = { findByKeyHash: vi.fn(), touchLastUsed: vi.fn() };
    const resolver = createResolver(repository);

    await expect(resolver.resolveByKey('not-a-store-key')).resolves.toEqual({ kind: 'invalid' });
    expect(repository.findByKeyHash).not.toHaveBeenCalled();
  });

  it('queries the resolver repository for each well-formed key lookup', async () => {
    const key = generateStoreKey().key;
    const repository = {
      findByKeyHash: vi.fn().mockResolvedValue(foundKey()),
      touchLastUsed: vi.fn().mockResolvedValue(undefined),
    };
    const resolver = createResolver(repository);

    await expect(resolver.resolveByKey(key)).resolves.toEqual({ kind: 'ok', store: baseProfile });
    await expect(resolver.resolveByKey(key)).resolves.toEqual({ kind: 'ok', store: baseProfile });

    expect(repository.findByKeyHash).toHaveBeenCalledTimes(2);
  });

  it('observes key revocation immediately on the next lookup', async () => {
    const key = generateStoreKey().key;
    const repository = {
      findByKeyHash: vi.fn().mockResolvedValueOnce(foundKey()).mockResolvedValueOnce(null),
      touchLastUsed: vi.fn().mockResolvedValue(undefined),
    };
    const resolver = createResolver(repository);

    await expect(resolver.resolveByKey(key)).resolves.toMatchObject({ kind: 'ok' });
    await expect(resolver.resolveByKey(key)).resolves.toEqual({ kind: 'invalid' });

    expect(repository.findByKeyHash).toHaveBeenCalledTimes(2);
  });

  it('does not cache unknown or revoked key results', async () => {
    const key = generateStoreKey().key;
    const repository = {
      findByKeyHash: vi.fn().mockResolvedValue(null),
      touchLastUsed: vi.fn().mockResolvedValue(undefined),
    };
    const resolver = createResolver(repository);

    await resolver.resolveByKey(key);
    await resolver.resolveByKey(key);

    expect(repository.findByKeyHash).toHaveBeenCalledTimes(2);
  });

  it('starts a last-used update without waiting for it when no timestamp exists', async () => {
    const key = generateStoreKey().key;
    const repository = {
      findByKeyHash: vi.fn().mockResolvedValue({ ...foundKey(), lastUsedAt: null }),
      touchLastUsed: vi.fn(() => new Promise<void>(() => {})),
    };
    const resolver = createResolver(repository);

    await expect(resolver.resolveByKey(key)).resolves.toMatchObject({ kind: 'ok' });
    expect(repository.touchLastUsed).toHaveBeenCalledWith('key-store-id-a');
  });

  it('reports suspended stores distinctly', async () => {
    const key = generateStoreKey().key;
    const repository = {
      findByKeyHash: vi.fn().mockResolvedValue(foundKey({ ...baseProfile, status: 'SUSPENDED' })),
      touchLastUsed: vi.fn().mockResolvedValue(undefined),
    };
    const resolver = createResolver(repository);

    await expect(resolver.resolveByKey(key)).resolves.toEqual({ kind: 'suspended' });
  });
});
