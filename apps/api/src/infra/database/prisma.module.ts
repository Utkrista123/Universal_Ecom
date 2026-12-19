import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service.js';
import { DatabaseProbeService } from './database-probe.service.js';
import { StaffIdentityRepository } from './staff-identity.repository.js';

@Global()
@Module({
  providers: [PrismaService, DatabaseProbeService, StaffIdentityRepository],
  exports: [PrismaService, DatabaseProbeService, StaffIdentityRepository],
})
export class PrismaModule {}
