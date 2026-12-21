import { Controller, Get, Param, Query } from '@nestjs/common';
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiQuery,
  ApiResponse,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import { z } from 'zod';
import { StorefrontRoute } from '../../common/tenancy/route-scope.decorators.js';
import { StorefrontCatalogService } from './storefront-catalog.service.js';
import {
  storefrontCategoryListSchema,
  storefrontCategoryQuerySchema,
  storefrontProductDetailSchema,
  storefrontProductListSchema,
  storefrontProductPageSchema,
  storefrontProductSlugSchema,
  sharedErrorSchema,
} from './storefront-catalog.schemas.js';

@ApiTags('storefront-catalog')
@ApiSecurity('StoreKey')
@StorefrontRoute()
@Controller('storefront')
export class StorefrontCatalogController {
  constructor(private readonly catalog: StorefrontCatalogService) {}

  @Get('categories')
  @ApiOkResponse({
    description: 'Category tree for the resolved store.',
    standardSchema: storefrontCategoryListSchema,
  })
  @ApiResponse({ status: 400, standardSchema: sharedErrorSchema })
  categories(
    @Query({ schema: storefrontCategoryQuerySchema })
    _query: z.output<typeof storefrontCategoryQuerySchema>,
  ) {
    return this.catalog.categories();
  }

  @Get('products')
  @ApiQuery({ name: 'cursor', required: false, type: String })
  @ApiQuery({ name: 'limit', required: false, type: Number, minimum: 1, maximum: 50, example: 20 })
  @ApiQuery({
    name: 'category',
    required: false,
    type: String,
    description: 'Category slug; includes descendants.',
  })
  @ApiQuery({ name: 'search', required: false, type: String, maxLength: 120 })
  @ApiQuery({
    name: 'minPrice',
    required: false,
    type: Number,
    minimum: 0,
    description: 'Smallest currency unit.',
  })
  @ApiQuery({
    name: 'maxPrice',
    required: false,
    type: Number,
    minimum: 0,
    description: 'Smallest currency unit.',
  })
  @ApiQuery({ name: 'inStock', required: false, type: Boolean })
  @ApiOkResponse({
    description: 'Newest-first cursor-paginated visible products.',
    standardSchema: storefrontProductPageSchema,
  })
  @ApiResponse({ status: 400, standardSchema: sharedErrorSchema })
  products(
    @Query({ schema: storefrontProductListSchema })
    query: z.output<typeof storefrontProductListSchema>,
  ) {
    return this.catalog.products(query);
  }

  @Get('products/:slug')
  @ApiOkResponse({
    description: 'Visible product detail with active variants and category breadcrumbs.',
    standardSchema: storefrontProductDetailSchema,
  })
  @ApiNotFoundResponse({ standardSchema: sharedErrorSchema })
  @ApiResponse({ status: 400, standardSchema: sharedErrorSchema })
  product(
    @Param({ schema: storefrontProductSlugSchema })
    params: z.output<typeof storefrontProductSlugSchema>,
  ) {
    return this.catalog.product(params.slug);
  }
}
