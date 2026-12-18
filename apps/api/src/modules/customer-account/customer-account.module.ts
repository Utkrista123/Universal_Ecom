import { Module } from '@nestjs/common';
import { CustomerAuthModule } from '../customer-auth/customer-auth.module.js';
import { CustomerAccountController } from './customer-account.controller.js';

@Module({ imports: [CustomerAuthModule], controllers: [CustomerAccountController] })
export class CustomerAccountModule {}
