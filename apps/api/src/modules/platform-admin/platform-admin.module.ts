import { Module } from '@nestjs/common';
import { PrismaModule } from '../../infra/database/prisma.module.js';
import { PlatformAdminController } from './platform-admin.controller.js';

@Module({ imports: [PrismaModule], controllers: [PlatformAdminController] })
export class PlatformAdminModule {}
