import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppConfigService } from '../../config/config.service.js';
import { hashStoreKey, generateStoreKey } from './store-key.js';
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

  it('returns a found store and uses its hash cache entry on the second lookup', async () => {
    const key = generateStoreKey().key;
    const repository = {
      findByKeyHash: vi.fn().mockResolvedValue(foundKey()),
      touchLastUsed: vi.fn().mockResolvedValue(undefined),
    };
    const resolver = createResolver(repository);

    await expect(resolver.resolveByKey(key)).resolves.toEqual({ kind: 'ok', store: baseProfile });
    await expect(resolver.resolveByKey(key)).resolves.toEqual({ kind: 'ok', store: baseProfile });

    expect(repository.findByKeyHash).toHaveBeenCalledTimes(1);
    const cache = (resolver as unknown as { cache: Map<string, unknown> }).cache;
    expect([...cache.keys()]).toEqual([hashStoreKey(key)]);
    expect(cache.has(key)).toBe(false);
  });

  it('refetches entries after their TTL expires', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    const key = generateStoreKey().key;
    const repository = {
      findByKeyHash: vi.fn().mockResolvedValue(foundKey()),
      touchLastUsed: vi.fn().mockResolvedValue(undefined),
    };
    const resolver = createResolver(repository, { STORE_CACHE_TTL_SECONDS: 1 });

    await resolver.resolveByKey(key);
    await vi.advanceTimersByTimeAsync(1001);
    await resolver.resolveByKey(key);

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

  it('evicts the least recently used key when the cache is full', async () => {
    const keys = [generateStoreKey().key, generateStoreKey().key, generateStoreKey().key];
    const profiles = keys.map((_, index) => ({
      ...baseProfile,
      id: `store-${index}`,
      slug: `store-${index}`,
    }));
    const repository = {
      findByKeyHash: vi.fn(async (hash: string) => {
        const index = keys.findIndex((key) => hashStoreKey(key) === hash);
        return foundKey(profiles[index] ?? baseProfile);
      }),
      touchLastUsed: vi.fn().mockResolvedValue(undefined),
    };
    const resolver = createResolver(repository, { STORE_CACHE_MAX_ENTRIES: 2 });

    await resolver.resolveByKey(keys[0]);
    await resolver.resolveByKey(keys[1]);
    await resolver.resolveByKey(keys[0]);
    await resolver.resolveByKey(keys[2]);
    await resolver.resolveByKey(keys[1]);

    expect(repository.findByKeyHash).toHaveBeenCalledTimes(4);
  });

  it('invalidates every cached key for the selected store only', async () => {
    const firstKey = generateStoreKey().key;
    const secondKey = generateStoreKey().key;
    const otherKey = generateStoreKey().key;
    const otherStore = { ...baseProfile, id: 'store-id-b', slug: 'store-b' };
    const repository = {
      findByKeyHash: vi.fn(async (hash: string) =>
        hash === hashStoreKey(otherKey) ? foundKey(otherStore) : foundKey(),
      ),
      touchLastUsed: vi.fn().mockResolvedValue(undefined),
    };
    const resolver = createResolver(repository);

    await resolver.resolveByKey(firstKey);
    await resolver.resolveByKey(secondKey);
    await resolver.resolveByKey(otherKey);
    resolver.invalidateStore(baseProfile.id);
    await resolver.resolveByKey(firstKey);
    await resolver.resolveByKey(otherKey);

    expect(repository.findByKeyHash).toHaveBeenCalledTimes(4);
  });
});
