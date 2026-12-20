import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service.js';
import { DatabaseProbeService } from './database-probe.service.js';
import { StaffIdentityRepository } from './staff-identity.repository.js';
import { StoreAdminGlobalService } from './store-admin-global.service.js';

@Global()
@Module({
  providers: [
    PrismaService,
    DatabaseProbeService,
    StaffIdentityRepository,
    StoreAdminGlobalService,
  ],
  exports: [PrismaService, DatabaseProbeService, StaffIdentityRepository, StoreAdminGlobalService],
})
export class PrismaModule {}
