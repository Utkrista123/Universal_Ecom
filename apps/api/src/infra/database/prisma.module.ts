import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service.js';
import { DatabaseProbeService } from './database-probe.service.js';

@Global()
@Module({
  providers: [PrismaService, DatabaseProbeService],
  exports: [PrismaService, DatabaseProbeService],
})
export class PrismaModule {}
