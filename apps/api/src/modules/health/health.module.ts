import { Module } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';
import { PrismaModule } from '../../infra/database/prisma.module.js';
import { HealthController } from './health.controller.js';
import { DatabaseHealthIndicator } from './database-health.indicator.js';

@Module({
  imports: [TerminusModule, PrismaModule],
  controllers: [HealthController],
  providers: [DatabaseHealthIndicator],
})
export class HealthModule {}
