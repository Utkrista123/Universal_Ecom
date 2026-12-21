import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { CartService } from './cart.service.js';
import { CartController } from './cart.controller.js';
@Module({ imports: [CatalogModule], controllers: [CartController], providers: [CartService] })
export class CartModule {}
