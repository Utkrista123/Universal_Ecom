import { Module } from '@nestjs/common';
import { TenancyModule } from '../../common/tenancy/tenancy.module.js';
import { StaffExampleController } from './staff-example.controller.js';

@Module({ imports: [TenancyModule], controllers: [StaffExampleController] })
export class StaffModule {}
