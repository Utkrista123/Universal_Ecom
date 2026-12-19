import { Global, Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { RouteInventoryCheck } from './route-inventory.check.js';
import { TenantContextMiddleware } from './tenant-context.middleware.js';
import { TenantContextService } from './tenant-context.js';
import { AuthContextService } from './auth-context.service.js';

@Global()
@Module({
  imports: [DiscoveryModule],
  providers: [
    TenantContextService,
    AuthContextService,
    TenantContextMiddleware,
    RouteInventoryCheck,
  ],
  exports: [TenantContextService, AuthContextService, TenantContextMiddleware],
})
export class TenancyModule {}
