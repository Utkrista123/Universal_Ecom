import { Module } from '@nestjs/common';
import { AccessTokenService } from './access-token.service.js';
import { PasswordService } from './password.service.js';

@Module({
  providers: [PasswordService, AccessTokenService],
  exports: [PasswordService, AccessTokenService],
})
export class AuthCryptoModule {}
