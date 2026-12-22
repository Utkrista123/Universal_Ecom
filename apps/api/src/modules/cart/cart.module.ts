import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { CartService } from './cart.service.js';
import { CartController } from './cart.controller.js';
import { CartCheckoutService } from './cart-checkout.service.js';
@Module({
  exports: [CartCheckoutService],
  imports: [CatalogModule],
  controllers: [CartController],
  providers: [CartService, CartCheckoutService],
})
export class CartModule {}
