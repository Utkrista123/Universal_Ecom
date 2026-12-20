import { Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '../../config/config.service.js';
import { hashStoreKey, isWellFormedStoreKey } from './store-key.js';
import type { StoreProfile } from './store-profile.js';
import { StoreResolverRepository } from './store.repository.js';

export type StoreResolution =
  { kind: 'invalid' } | { kind: 'suspended' } | { kind: 'ok'; store: StoreProfile };

const LAST_USED_UPDATE_INTERVAL_MS = 5 * 60 * 1000;

@Injectable()
export class StoreResolverService {
  private readonly logger = new Logger(StoreResolverService.name);
  constructor(
    private readonly repository: StoreResolverRepository,
    _config: AppConfigService,
  ) {}

  async resolveByKey(rawKey: unknown): Promise<StoreResolution> {
    if (!isWellFormedStoreKey(rawKey)) return { kind: 'invalid' };

    const hash = hashStoreKey(rawKey);
    const resolved = await this.repository.findByKeyHash(hash);
    if (!resolved) return { kind: 'invalid' };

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

  // Kept as a compatibility hook for resolver callers; lookups are uncached.
  invalidateStore(_storeId: string): void {}

  private toResolution(store: StoreProfile): StoreResolution {
    return store.status === 'SUSPENDED' ? { kind: 'suspended' } : { kind: 'ok', store };
  }
}
