import { Module } from '@nestjs/common';
import { AppConfigModule } from '../../config/config.module.js';
import { PrismaModule } from '../../infra/database/prisma.module.js';
import { TenancyModule } from '../../common/tenancy/tenancy.module.js';
import { StoresController } from './stores.controller.js';
import { StoreResolverRepository } from './store.repository.js';
import { StoreResolverService } from './store-resolver.service.js';

@Module({
  imports: [AppConfigModule, PrismaModule, TenancyModule],
  controllers: [StoresController],
  providers: [StoreResolverRepository, StoreResolverService],
  exports: [StoreResolverService],
})
export class StoresModule {}
