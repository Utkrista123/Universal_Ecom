import { Global, Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { RouteInventoryCheck } from './route-inventory.check.js';
import { TenantContextMiddleware } from './tenant-context.middleware.js';
import { TenantContextService } from './tenant-context.js';

@Global()
@Module({
  imports: [DiscoveryModule],
  providers: [TenantContextService, TenantContextMiddleware, RouteInventoryCheck],
  exports: [TenantContextService, TenantContextMiddleware],
})
export class TenancyModule {}
