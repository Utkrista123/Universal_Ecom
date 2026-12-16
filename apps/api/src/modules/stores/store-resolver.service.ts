import { Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '../../config/config.service.js';
import { hashStoreKey, isWellFormedStoreKey } from './store-key.js';
import type { StoreProfile } from './store-profile.js';
import { StoreResolverRepository } from './store.repository.js';

export type StoreResolution =
  { kind: 'invalid' } | { kind: 'suspended' } | { kind: 'ok'; store: StoreProfile };

interface CachedStore {
  store: StoreProfile;
  expiresAt: number;
}

const LAST_USED_UPDATE_INTERVAL_MS = 5 * 60 * 1000;

@Injectable()
export class StoreResolverService {
  private readonly logger = new Logger(StoreResolverService.name);
  private readonly cache = new Map<string, CachedStore>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;

  constructor(
    private readonly repository: StoreResolverRepository,
    config: AppConfigService,
  ) {
    this.ttlMs = (config.settings.STORE_CACHE_TTL_SECONDS ?? 30) * 1000;
    this.maxEntries = config.settings.STORE_CACHE_MAX_ENTRIES ?? 1000;
  }

  async resolveByKey(rawKey: unknown): Promise<StoreResolution> {
    if (!isWellFormedStoreKey(rawKey)) return { kind: 'invalid' };

    const hash = hashStoreKey(rawKey);
    const cached = this.readCache(hash);
    if (cached) return this.toResolution(cached.store);

    const resolved = await this.repository.findByKeyHash(hash);
    if (!resolved) return { kind: 'invalid' };

    this.writeCache(hash, resolved.store);
    if (
      resolved.lastUsedAt === null ||
      Date.now() - resolved.lastUsedAt.getTime() > LAST_USED_UPDATE_INTERVAL_MS
    ) {
      void this.repository.touchLastUsed(resolved.keyId).catch(() => {
        this.logger.warn('Could not update last_used_at for a resolved store key.');
      });
    }

    return this.toResolution(resolved.store);
  }

  // This cache is per-instance and moves to Redis when we run more than one instance.
  invalidateStore(storeId: string): void {
    for (const [hash, cached] of this.cache) {
      if (cached.store.id === storeId) this.cache.delete(hash);
    }
  }

  private readCache(hash: string): CachedStore | undefined {
    const cached = this.cache.get(hash);
    if (!cached) return undefined;
    if (cached.expiresAt <= Date.now()) {
      this.cache.delete(hash);
      return undefined;
    }

    this.cache.delete(hash);
    this.cache.set(hash, cached);
    return cached;
  }

  private writeCache(hash: string, store: StoreProfile): void {
    if (this.maxEntries < 1) return;

    this.cache.delete(hash);
    this.cache.set(hash, { store, expiresAt: Date.now() + this.ttlMs });
    while (this.cache.size > this.maxEntries) {
      const leastRecentlyUsed = this.cache.keys().next().value;
      if (leastRecentlyUsed === undefined) return;
      this.cache.delete(leastRecentlyUsed);
    }
  }

  private toResolution(store: StoreProfile): StoreResolution {
    // A suspension or revocation can take up to the cache TTL to apply to an already cached key.
    return store.status === 'SUSPENDED' ? { kind: 'suspended' } : { kind: 'ok', store };
  }
}
