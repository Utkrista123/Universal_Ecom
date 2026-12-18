import { Module } from '@nestjs/common';
import { AuthCryptoModule } from '../../common/auth/auth-crypto.module.js';
import { TenantDbModule } from '../../infra/database/tenant-db.module.js';
import { CustomerAuthController } from './customer-auth.controller.js';
import { CustomerAuthService } from './customer-auth.service.js';
import { SessionService } from './session.service.js';

@Module({
  imports: [AuthCryptoModule, TenantDbModule],
  controllers: [CustomerAuthController],
  providers: [CustomerAuthService, SessionService],
  exports: [CustomerAuthService, SessionService],
})
export class CustomerAuthModule {}
