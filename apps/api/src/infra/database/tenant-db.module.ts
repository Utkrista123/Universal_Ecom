import { Global, Module } from '@nestjs/common';
import { TenancyModule } from '../../common/tenancy/tenancy.module.js';
import { PrismaModule } from './prisma.module.js';
import { TenantDbService } from './tenant-db.service.js';
import { ModelClassificationCheck } from './model-registry.js';

@Global()
@Module({
  imports: [PrismaModule, TenancyModule],
  providers: [TenantDbService, ModelClassificationCheck],
  exports: [TenantDbService],
})
export class TenantDbModule {}
