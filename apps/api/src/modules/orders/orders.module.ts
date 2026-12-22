import { Module } from '@nestjs/common';
import { CartModule } from '../cart/cart.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { CheckoutController } from './checkout.controller.js';
import { CheckoutService } from './checkout.service.js';
import { CustomerOrdersController } from './customer-orders.controller.js';
import { GuestOrdersController } from './guest-orders.controller.js';
import { StaffOrdersController } from './staff-orders.controller.js';
import { OrderReadService } from './order-read.service.js';
import { OrderManagementService } from './order-management.service.js';
@Module({
  imports: [CartModule, CatalogModule],
  controllers: [
    CheckoutController,
    CustomerOrdersController,
    GuestOrdersController,
    StaffOrdersController,
  ],
  providers: [CheckoutService, OrderReadService, OrderManagementService],
})
export class OrdersModule {}
