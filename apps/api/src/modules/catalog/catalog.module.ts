import { Module } from '@nestjs/common';
import { CatalogController } from './catalog.controller.js';
import { CatalogService } from './catalog.service.js';
import { StorefrontCatalogController } from './storefront-catalog.controller.js';
import { StorefrontCatalogService } from './storefront-catalog.service.js';

@Module({
  controllers: [CatalogController, StorefrontCatalogController],
  providers: [CatalogService, StorefrontCatalogService],
})
export class CatalogModule {}
