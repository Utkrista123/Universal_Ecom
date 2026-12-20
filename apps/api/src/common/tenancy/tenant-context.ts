import { AsyncLocalStorage } from 'node:async_hooks';
import { Injectable, InternalServerErrorException } from '@nestjs/common';
import type { StoreProfile } from '../../modules/stores/store-profile.js';

interface TenantContextHolder {
  store?: StoreProfile;
  customer?: { customerId: string; sessionId: string; familyId: string };
  staff?: {
    userId: string;
    sessionId: string;
    familyId: string;
    activeStoreId: string | null;
    role: 'OWNER' | 'ADMIN' | 'STAFF' | null;
    isPlatformAdmin: boolean;
  };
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

  currentCustomer(): TenantContextHolder['customer'] {
    return tenantContextStorage.getStore()?.customer;
  }
  requireCustomer(): NonNullable<TenantContextHolder['customer']> {
    const customer = this.currentCustomer();
    if (!customer)
      throw new InternalServerErrorException('Customer context is missing.', {
        errorCode: 'INTERNAL_ERROR',
      });
    return customer;
  }

  currentStaff(): TenantContextHolder['staff'] {
    return tenantContextStorage.getStore()?.staff;
  }
  requireStaff(): NonNullable<TenantContextHolder['staff']> {
    const staff = this.currentStaff();
    if (!staff)
      throw new InternalServerErrorException('Staff context is missing.', {
        errorCode: 'INTERNAL_ERROR',
      });
    return staff;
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

  /** @internal Used only by CustomerAuthGuard after token and session validation. */
  setCustomer(customer: NonNullable<TenantContextHolder['customer']>): void {
    const holder = tenantContextStorage.getStore();
    if (!holder)
      throw new InternalServerErrorException('Tenant context is missing.', {
        errorCode: 'INTERNAL_ERROR',
      });
    holder.customer = customer;
  }

  /** @internal Used only by StaffAuthGuard after live identity/session validation. */
  setStaff(staff: NonNullable<TenantContextHolder['staff']>): void {
    const holder = tenantContextStorage.getStore();
    if (!holder)
      throw new InternalServerErrorException('Tenant context is missing.', {
        errorCode: 'INTERNAL_ERROR',
      });
    holder.staff = staff;
  }
}
