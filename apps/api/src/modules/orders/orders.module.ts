import { Module } from '@nestjs/common';
import { CartModule } from '../cart/cart.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { CheckoutController } from './checkout.controller.js';
import { CheckoutService } from './checkout.service.js';
@Module({
  imports: [CartModule, CatalogModule],
  controllers: [CheckoutController],
  providers: [CheckoutService],
})
export class OrdersModule {}
