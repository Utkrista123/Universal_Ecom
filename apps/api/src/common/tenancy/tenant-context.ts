import { AsyncLocalStorage } from 'node:async_hooks';
import { Injectable, InternalServerErrorException } from '@nestjs/common';
import type { StoreProfile } from '../../modules/stores/store-profile.js';

interface TenantContextHolder {
  store?: StoreProfile;
}

const tenantContextStorage = new AsyncLocalStorage<TenantContextHolder>();

@Injectable()
export class TenantContextService {
  current(): StoreProfile | undefined {
    return tenantContextStorage.getStore()?.store;
  }

  requireStore(): StoreProfile {
    const store = this.current();
    if (!store) {
      throw new InternalServerErrorException('Tenant context is missing.', {
        errorCode: 'INTERNAL_ERROR',
      });
    }
    return store;
  }

  runWithContext<T>(callback: () => T): T {
    return tenantContextStorage.run({}, callback);
  }

  /** @internal Used only by RouteScopeGuard after resolving a valid store key. */
  setStore(store: StoreProfile): void {
    const holder = tenantContextStorage.getStore();
    if (!holder) {
      throw new InternalServerErrorException('Tenant context is missing.', {
        errorCode: 'INTERNAL_ERROR',
      });
    }
    holder.store = store;
  }
}
