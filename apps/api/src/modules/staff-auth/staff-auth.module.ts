import { Module } from '@nestjs/common';
import { AuthCryptoModule } from '../../common/auth/auth-crypto.module.js';
import { PrismaModule } from '../../infra/database/prisma.module.js';
import { TenancyModule } from '../../common/tenancy/tenancy.module.js';
import { StaffSessionService } from '../../common/auth/staff-session.service.js';
import { StaffAuthController } from './staff-auth.controller.js';
import { StaffAuthService } from './staff-auth.service.js';

@Module({
  imports: [AuthCryptoModule, PrismaModule, TenancyModule],
  controllers: [StaffAuthController],
  providers: [StaffSessionService, StaffAuthService],
})
export class StaffAuthModule {}
