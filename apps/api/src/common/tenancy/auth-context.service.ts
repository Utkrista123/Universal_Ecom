import { Injectable } from '@nestjs/common';
import { TenantContextService } from './tenant-context.js';

export interface CustomerPrincipal {
  customerId: string;
  sessionId: string;
  familyId: string;
}

@Injectable()
export class AuthContextService {
  constructor(private readonly tenantContext: TenantContextService) {}

  requireStaff(): ReturnType<TenantContextService['requireStaff']> {
    return this.tenantContext.requireStaff();
  }

  currentCustomer(): CustomerPrincipal | undefined {
    return this.tenantContext.currentCustomer();
  }

  requireCustomer(): CustomerPrincipal {
    return this.tenantContext.requireCustomer();
  }
}
