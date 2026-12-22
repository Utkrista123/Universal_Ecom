import { Module } from '@nestjs/common';
import { CatalogController } from './catalog.controller.js';
import { CatalogService } from './catalog.service.js';
import { StorefrontCatalogController } from './storefront-catalog.controller.js';
import { StorefrontCatalogService } from './storefront-catalog.service.js';

import { CatalogPurchasingService } from './catalog-purchasing.service.js';
@Module({
  exports: [CatalogPurchasingService],
  controllers: [CatalogController, StorefrontCatalogController],
  providers: [CatalogPurchasingService, CatalogService, StorefrontCatalogService],
})
export class CatalogModule {}
