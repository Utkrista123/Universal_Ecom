import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiBody,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiQuery,
  ApiResponse,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import { z } from 'zod';
import { RequirePermission } from '../../common/auth/require-permission.decorator.js';
import { StaffRoute } from '../../common/tenancy/route-scope.decorators.js';
import { CatalogService } from './catalog.service.js';
import {
  categoryCreateSchema,
  categoryListSchema,
  categoryMoveSchema,
  categoryParamSchema,
  categoryUpdateSchema,
  imageCreateSchema,
  imageParamSchema,
  imageReorderSchema,
  optionCreateSchema,
  optionParamSchema,
  optionUpdateSchema,
  optionValueCreateSchema,
  optionValueParamSchema,
  optionValueUpdateSchema,
  productCreateSchema,
  productListSchema,
  productParamSchema,
  productUpdateSchema,
  sharedErrorSchema,
  stockUpdateSchema,
  variantCreateSchema,
  variantParamSchema,
  variantUpdateSchema,
} from './catalog.schemas.js';

const categoryResponse = z.strictObject({
  id: z.string().uuid(),
  parentId: z.string().uuid().nullable(),
  name: z.string(),
  slug: z.string(),
  position: z.number().int(),
});
const moneyResponse = z.strictObject({ amount: z.number().int(), currency: z.string() });
const inventoryResponse = z.strictObject({
  id: z.string().uuid(),
  storeId: z.string().uuid(),
  variantId: z.string().uuid(),
  quantityOnHand: z.number().int(),
  allowBackorder: z.boolean(),
  lowStockThreshold: z.number().int(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
const imageResponse = z.strictObject({
  id: z.string().uuid(),
  storeId: z.string().uuid(),
  productId: z.string().uuid(),
  url: z.string(),
  altText: z.string().nullable(),
  position: z.number().int(),
  createdAt: z.iso.datetime(),
});
const variantResponse = z.strictObject({
  id: z.string().uuid(),
  title: z.string(),
  sku: z.string(),
  price: moneyResponse,
  compareAt: moneyResponse.nullable(),
  trackStock: z.boolean(),
  status: z.enum(['ACTIVE', 'INACTIVE']),
  inventoryLevel: inventoryResponse.nullable(),
  weightGrams: z.number().int().nullable(),
  optionKey: z.string().nullable(),
  optionValueIds: z.array(z.string().uuid()),
});
const productResponse = z.strictObject({
  id: z.string().uuid(),
  title: z.string(),
  slug: z.string(),
  description: z.string(),
  lowestActiveVariantPrice: z.number().int().nullable(),
  seoTitle: z.string().nullable(),
  seoDescription: z.string().nullable(),
  attributes: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
  status: z.enum(['DRAFT', 'ACTIVE', 'ARCHIVED']),
  archivedAt: z.iso.datetime().nullable(),
  categoryId: z.string().uuid().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  images: z.array(imageResponse),
  variants: z.array(variantResponse),
});
const productPageResponse = z.strictObject({
  items: z.array(productResponse),
  nextCursor: z.string().nullable(),
});
const optionValueResponse = z.strictObject({
  id: z.string().uuid(),
  storeId: z.string().uuid(),
  productId: z.string().uuid(),
  optionId: z.string().uuid(),
  value: z.string(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
const optionResponse = z.strictObject({
  id: z.string().uuid(),
  storeId: z.string().uuid(),
  productId: z.string().uuid(),
  name: z.string(),
  position: z.number().int(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  values: z.array(optionValueResponse),
});

@ApiTags('staff-catalog')
@ApiSecurity('StaffBearer')
@StaffRoute()
@Controller('staff/catalog')
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get('categories')
  @RequirePermission('catalog.manage')
  @ApiOkResponse({
    description: 'Categories ordered for tree rendering.',
    standardSchema: z.array(categoryResponse),
  })
  @ApiResponse({ status: 401, standardSchema: sharedErrorSchema })
  @ApiResponse({ status: 403, standardSchema: sharedErrorSchema })
  listCategories(
    @Query({ schema: categoryListSchema }) _query: z.output<typeof categoryListSchema>,
  ) {
    return this.catalog.listCategories();
  }

  @Post('categories')
  @RequirePermission('catalog.manage')
  @ApiBody({
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['name'],
      properties: {
        name: { type: 'string', minLength: 1, maxLength: 120 },
        slug: { type: 'string' },
        position: { type: 'integer', minimum: 0, default: 0 },
        parentId: { type: 'string', format: 'uuid', nullable: true },
      },
    },
  })
  @ApiCreatedResponse({ standardSchema: categoryResponse })
  @ApiResponse({ status: 400, standardSchema: sharedErrorSchema })
  @ApiResponse({ status: 404, standardSchema: sharedErrorSchema })
  @ApiResponse({ status: 409, standardSchema: sharedErrorSchema })
  createCategory(
    @Body({ schema: categoryCreateSchema }) body: z.output<typeof categoryCreateSchema>,
  ) {
    return this.catalog.createCategory(body);
  }

  @Patch('categories/:categoryId')
  @RequirePermission('catalog.manage')
  @ApiBody({
    schema: {
      type: 'object',
      additionalProperties: false,
      minProperties: 1,
      properties: {
        name: { type: 'string', minLength: 1, maxLength: 120 },
        slug: { type: 'string' },
        position: { type: 'integer', minimum: 0 },
      },
    },
  })
  @ApiOkResponse({ standardSchema: categoryResponse })
  @ApiResponse({ status: 400, standardSchema: sharedErrorSchema })
  @ApiResponse({ status: 404, standardSchema: sharedErrorSchema })
  @ApiResponse({ status: 409, standardSchema: sharedErrorSchema })
  updateCategory(
    @Param({ schema: categoryParamSchema }) params: z.output<typeof categoryParamSchema>,
    @Body({ schema: categoryUpdateSchema }) body: z.output<typeof categoryUpdateSchema>,
  ) {
    return this.catalog.updateCategory(params.categoryId, body);
  }

  @Patch('categories/:categoryId/parent')
  @RequirePermission('catalog.manage')
  @ApiBody({
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['parentId'],
      properties: {
        parentId: { type: 'string', format: 'uuid', nullable: true },
      },
    },
  })
  @ApiOkResponse({ standardSchema: categoryResponse })
  @ApiResponse({ status: 400, standardSchema: sharedErrorSchema })
  @ApiResponse({ status: 404, standardSchema: sharedErrorSchema })
  @ApiResponse({ status: 409, standardSchema: sharedErrorSchema })
  moveCategory(
    @Param({ schema: categoryParamSchema }) params: z.output<typeof categoryParamSchema>,
    @Body({ schema: categoryMoveSchema }) body: z.output<typeof categoryMoveSchema>,
  ) {
    return this.catalog.moveCategory(params.categoryId, body.parentId);
  }

  @Delete('categories/:categoryId')
  @RequirePermission('catalog.manage')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'Deleted an unused category.' })
  @ApiResponse({ status: 404, standardSchema: sharedErrorSchema })
  @ApiResponse({ status: 409, standardSchema: sharedErrorSchema })
  deleteCategory(
    @Param({ schema: categoryParamSchema }) params: z.output<typeof categoryParamSchema>,
  ) {
    return this.catalog.deleteCategory(params.categoryId);
  }

  @Post('products')
  @RequirePermission('catalog.manage')
  @ApiBody({
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['title', 'variant'],
      properties: {
        title: { type: 'string', minLength: 1, maxLength: 200 },
        slug: { type: 'string' },
        description: { type: 'string', maxLength: 50000, default: '' },
        seoTitle: { type: 'string', minLength: 1, maxLength: 70, nullable: true },
        seoDescription: { type: 'string', minLength: 1, maxLength: 160, nullable: true },
        categoryId: { type: 'string', format: 'uuid', nullable: true },
        variant: {
          type: 'object',
          additionalProperties: false,
          required: ['title', 'sku', 'priceAmount'],
          properties: {
            title: { type: 'string', minLength: 1 },
            sku: { type: 'string', minLength: 1 },
            priceAmount: { type: 'integer', minimum: 0 },
            compareAtAmount: { type: 'integer', minimum: 0, nullable: true },
            trackStock: { type: 'boolean', default: true },
            quantityOnHand: { type: 'integer', minimum: 0, default: 0 },
            allowBackorder: { type: 'boolean', default: false },
            lowStockThreshold: { type: 'integer', minimum: 0, default: 0 },
          },
        },
      },
    },
  })
  @ApiCreatedResponse({ standardSchema: productResponse })
  @ApiResponse({ status: 400, standardSchema: sharedErrorSchema })
  @ApiResponse({ status: 404, standardSchema: sharedErrorSchema })
  @ApiResponse({ status: 409, standardSchema: sharedErrorSchema })
  createProduct(@Body({ schema: productCreateSchema }) body: z.output<typeof productCreateSchema>) {
    return this.catalog.createProduct(body);
  }

  @Get('products')
  @RequirePermission('catalog.manage')
  @ApiQuery({ name: 'cursor', required: false, type: String })
  @ApiQuery({ name: 'limit', required: false, type: Number, minimum: 1, maximum: 50, example: 20 })
  @ApiQuery({ name: 'status', required: false, enum: ['DRAFT', 'ACTIVE', 'ARCHIVED'] })
  @ApiQuery({ name: 'categoryId', required: false, type: String, format: 'uuid' })
  @ApiQuery({ name: 'search', required: false, type: String, maxLength: 120 })
  @ApiOkResponse({
    description: 'Cursor-paginated merchant products.',
    standardSchema: productPageResponse,
  })
  @ApiResponse({ status: 400, standardSchema: sharedErrorSchema })
  listProducts(@Query({ schema: productListSchema }) query: z.output<typeof productListSchema>) {
    return this.catalog.listProducts(query);
  }

  @Get('products/:productId')
  @RequirePermission('catalog.manage')
  @ApiOkResponse({ standardSchema: productResponse })
  @ApiResponse({ status: 404, standardSchema: sharedErrorSchema })
  async getProduct(
    @Param({ schema: productParamSchema }) params: z.output<typeof productParamSchema>,
  ) {
    const product = await this.catalog.getProduct(params.productId);
    if (!product) throw new NotFoundException('Product not found.', { errorCode: 'NOT_FOUND' });
    return product;
  }

  @Patch('products/:productId')
  @RequirePermission('catalog.manage')
  @ApiBody({
    schema: {
      type: 'object',
      additionalProperties: false,
      minProperties: 1,
      properties: {
        title: { type: 'string', minLength: 1, maxLength: 200 },
        slug: { type: 'string' },
        description: { type: 'string', maxLength: 50000 },
        seoTitle: { type: 'string', minLength: 1, maxLength: 70, nullable: true },
        seoDescription: { type: 'string', minLength: 1, maxLength: 160, nullable: true },
        categoryId: { type: 'string', format: 'uuid', nullable: true },
      },
    },
  })
  @ApiOkResponse({ standardSchema: productResponse })
  @ApiResponse({ status: 400, standardSchema: sharedErrorSchema })
  @ApiResponse({ status: 404, standardSchema: sharedErrorSchema })
  @ApiResponse({ status: 409, standardSchema: sharedErrorSchema })
  updateProduct(
    @Param({ schema: productParamSchema }) params: z.output<typeof productParamSchema>,
    @Body({ schema: productUpdateSchema }) body: z.output<typeof productUpdateSchema>,
  ) {
    return this.catalog.updateProduct(params.productId, body);
  }

  @Post('products/:productId/publish')
  @RequirePermission('catalog.manage')
  @ApiOkResponse({ standardSchema: productResponse })
  @ApiResponse({ status: 404, standardSchema: sharedErrorSchema })
  @ApiResponse({ status: 409, standardSchema: sharedErrorSchema })
  publish(@Param({ schema: productParamSchema }) params: z.output<typeof productParamSchema>) {
    return this.catalog.setProductStatus(params.productId, 'publish');
  }

  @Post('products/:productId/unpublish')
  @RequirePermission('catalog.manage')
  @ApiOkResponse({ standardSchema: productResponse })
  @ApiResponse({ status: 404, standardSchema: sharedErrorSchema })
  @ApiResponse({ status: 409, standardSchema: sharedErrorSchema })
  unpublish(@Param({ schema: productParamSchema }) params: z.output<typeof productParamSchema>) {
    return this.catalog.setProductStatus(params.productId, 'unpublish');
  }

  @Post('products/:productId/archive')
  @RequirePermission('catalog.manage')
  @ApiOkResponse({ standardSchema: productResponse })
  @ApiResponse({ status: 404, standardSchema: sharedErrorSchema })
  @ApiResponse({ status: 409, standardSchema: sharedErrorSchema })
  archive(@Param({ schema: productParamSchema }) params: z.output<typeof productParamSchema>) {
    return this.catalog.setProductStatus(params.productId, 'archive');
  }

  @Post('products/:productId/unarchive')
  @RequirePermission('catalog.manage')
  @ApiOkResponse({ standardSchema: productResponse })
  @ApiResponse({ status: 404, standardSchema: sharedErrorSchema })
  @ApiResponse({ status: 409, standardSchema: sharedErrorSchema })
  unarchive(@Param({ schema: productParamSchema }) params: z.output<typeof productParamSchema>) {
    return this.catalog.setProductStatus(params.productId, 'unarchive');
  }

  @Post('products/:productId/variants')
  @RequirePermission('catalog.manage')
  @ApiBody({
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['title', 'sku', 'priceAmount'],
      properties: {
        title: { type: 'string', minLength: 1 },
        sku: { type: 'string', minLength: 1 },
        priceAmount: { type: 'integer', minimum: 0 },
        compareAtAmount: { type: 'integer', minimum: 0, nullable: true },
        trackStock: { type: 'boolean', default: true },
        quantityOnHand: { type: 'integer', minimum: 0, default: 0 },
        allowBackorder: { type: 'boolean', default: false },
        lowStockThreshold: { type: 'integer', minimum: 0, default: 0 },
        optionValueIds: { type: 'array', maxItems: 3, items: { type: 'string', format: 'uuid' } },
      },
    },
  })
  @ApiCreatedResponse({ standardSchema: variantResponse })
  @ApiResponse({ status: 400, standardSchema: sharedErrorSchema })
  @ApiResponse({ status: 404, standardSchema: sharedErrorSchema })
  @ApiResponse({ status: 409, standardSchema: sharedErrorSchema })
  addVariant(
    @Param({ schema: productParamSchema }) params: z.output<typeof productParamSchema>,
    @Body({ schema: variantCreateSchema }) body: z.output<typeof variantCreateSchema>,
  ) {
    return this.catalog.addVariant(params.productId, body);
  }

  @Get('products/:productId/options')
  @RequirePermission('catalog.manage')
  @ApiOkResponse({ standardSchema: z.array(optionResponse) })
  @ApiResponse({ status: 404, standardSchema: sharedErrorSchema })
  listOptions(@Param({ schema: productParamSchema }) params: z.output<typeof productParamSchema>) {
    return this.catalog.listOptions(params.productId);
  }

  @Post('products/:productId/options')
  @RequirePermission('catalog.manage')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['name'],
      properties: { name: { type: 'string', minLength: 1, maxLength: 50 } },
      additionalProperties: false,
    },
  })
  @ApiCreatedResponse({ standardSchema: optionResponse })
  @ApiResponse({ status: 400, standardSchema: sharedErrorSchema })
  @ApiResponse({ status: 404, standardSchema: sharedErrorSchema })
  @ApiResponse({ status: 409, standardSchema: sharedErrorSchema })
  createOption(
    @Param({ schema: productParamSchema }) params: z.output<typeof productParamSchema>,
    @Body({ schema: optionCreateSchema }) body: z.output<typeof optionCreateSchema>,
  ) {
    return this.catalog.createOption(params.productId, body);
  }

  @Patch('options/:optionId')
  @RequirePermission('catalog.manage')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['name'],
      properties: { name: { type: 'string', minLength: 1, maxLength: 50 } },
      additionalProperties: false,
    },
  })
  @ApiOkResponse({ standardSchema: optionResponse })
  @ApiResponse({ status: 400, standardSchema: sharedErrorSchema })
  @ApiResponse({ status: 404, standardSchema: sharedErrorSchema })
  @ApiResponse({ status: 409, standardSchema: sharedErrorSchema })
  updateOption(
    @Param({ schema: optionParamSchema }) params: z.output<typeof optionParamSchema>,
    @Body({ schema: optionUpdateSchema }) body: z.output<typeof optionUpdateSchema>,
  ) {
    return this.catalog.updateOption(params.optionId, body);
  }

  @Delete('options/:optionId')
  @RequirePermission('catalog.manage')
  @HttpCode(204)
  @ApiNoContentResponse()
  @ApiResponse({ status: 404, standardSchema: sharedErrorSchema })
  @ApiResponse({ status: 409, standardSchema: sharedErrorSchema })
  deleteOption(@Param({ schema: optionParamSchema }) params: z.output<typeof optionParamSchema>) {
    return this.catalog.deleteOption(params.optionId);
  }

  @Post('options/:optionId/values')
  @RequirePermission('catalog.manage')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['value'],
      properties: { value: { type: 'string', minLength: 1, maxLength: 100 } },
      additionalProperties: false,
    },
  })
  @ApiCreatedResponse({ standardSchema: optionValueResponse })
  @ApiResponse({ status: 400, standardSchema: sharedErrorSchema })
  @ApiResponse({ status: 404, standardSchema: sharedErrorSchema })
  @ApiResponse({ status: 409, standardSchema: sharedErrorSchema })
  createOptionValue(
    @Param({ schema: optionParamSchema }) params: z.output<typeof optionParamSchema>,
    @Body({ schema: optionValueCreateSchema }) body: z.output<typeof optionValueCreateSchema>,
  ) {
    return this.catalog.createOptionValue(params.optionId, body);
  }

  @Patch('option-values/:valueId')
  @RequirePermission('catalog.manage')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['value'],
      properties: { value: { type: 'string', minLength: 1, maxLength: 100 } },
      additionalProperties: false,
    },
  })
  @ApiOkResponse({ standardSchema: optionValueResponse })
  @ApiResponse({ status: 400, standardSchema: sharedErrorSchema })
  @ApiResponse({ status: 404, standardSchema: sharedErrorSchema })
  @ApiResponse({ status: 409, standardSchema: sharedErrorSchema })
  updateOptionValue(
    @Param({ schema: optionValueParamSchema }) params: z.output<typeof optionValueParamSchema>,
    @Body({ schema: optionValueUpdateSchema }) body: z.output<typeof optionValueUpdateSchema>,
  ) {
    return this.catalog.updateOptionValue(params.valueId, body);
  }

  @Delete('option-values/:valueId')
  @RequirePermission('catalog.manage')
  @HttpCode(204)
  @ApiNoContentResponse()
  @ApiResponse({ status: 404, standardSchema: sharedErrorSchema })
  @ApiResponse({ status: 409, standardSchema: sharedErrorSchema })
  deleteOptionValue(
    @Param({ schema: optionValueParamSchema }) params: z.output<typeof optionValueParamSchema>,
  ) {
    return this.catalog.deleteOptionValue(params.valueId);
  }

  @Patch('variants/:variantId')
  @RequirePermission('catalog.manage')
  @ApiBody({
    schema: {
      type: 'object',
      additionalProperties: false,
      minProperties: 1,
      properties: {
        title: { type: 'string', minLength: 1 },
        sku: { type: 'string', minLength: 1 },
        priceAmount: { type: 'integer', minimum: 0 },
        compareAtAmount: { type: 'integer', minimum: 0, nullable: true },
        trackStock: { type: 'boolean' },
        status: { type: 'string', enum: ['ACTIVE', 'INACTIVE'] },
        optionValueIds: { type: 'array', maxItems: 3, items: { type: 'string', format: 'uuid' } },
      },
    },
  })
  @ApiOkResponse({ standardSchema: variantResponse })
  @ApiResponse({ status: 400, standardSchema: sharedErrorSchema })
  @ApiResponse({ status: 404, standardSchema: sharedErrorSchema })
  @ApiResponse({ status: 409, standardSchema: sharedErrorSchema })
  updateVariant(
    @Param({ schema: variantParamSchema }) params: z.output<typeof variantParamSchema>,
    @Body({ schema: variantUpdateSchema }) body: z.output<typeof variantUpdateSchema>,
  ) {
    return this.catalog.updateVariant(params.variantId, body);
  }

  @Post('variants/:variantId/deactivate')
  @RequirePermission('catalog.manage')
  @ApiOkResponse({ standardSchema: variantResponse })
  @ApiResponse({ status: 404, standardSchema: sharedErrorSchema })
  deactivateVariant(
    @Param({ schema: variantParamSchema }) params: z.output<typeof variantParamSchema>,
  ) {
    return this.catalog.deactivateVariant(params.variantId);
  }

  @Put('variants/:variantId/stock')
  @RequirePermission('catalog.manage')
  @ApiBody({
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['quantityOnHand', 'allowBackorder', 'lowStockThreshold'],
      properties: {
        quantityOnHand: { type: 'integer', minimum: 0 },
        allowBackorder: { type: 'boolean' },
        lowStockThreshold: { type: 'integer', minimum: 0 },
      },
    },
  })
  @ApiOkResponse({ standardSchema: inventoryResponse })
  @ApiResponse({ status: 400, standardSchema: sharedErrorSchema })
  @ApiResponse({ status: 404, standardSchema: sharedErrorSchema })
  setStock(
    @Param({ schema: variantParamSchema }) params: z.output<typeof variantParamSchema>,
    @Body({ schema: stockUpdateSchema }) body: z.output<typeof stockUpdateSchema>,
  ) {
    return this.catalog.setStock(params.variantId, body);
  }

  @Post('products/:productId/images')
  @RequirePermission('catalog.manage')
  @ApiBody({
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['url'],
      properties: {
        url: { type: 'string', format: 'uri', pattern: '^https?://' },
        altText: { type: 'string', maxLength: 500, nullable: true },
        position: { type: 'integer', minimum: 0, default: 0 },
      },
    },
  })
  @ApiCreatedResponse({ standardSchema: imageResponse })
  @ApiResponse({ status: 400, standardSchema: sharedErrorSchema })
  @ApiResponse({ status: 404, standardSchema: sharedErrorSchema })
  addImage(
    @Param({ schema: productParamSchema }) params: z.output<typeof productParamSchema>,
    @Body({ schema: imageCreateSchema }) body: z.output<typeof imageCreateSchema>,
  ) {
    return this.catalog.addImage(params.productId, body);
  }

  @Delete('products/:productId/images/:imageId')
  @RequirePermission('catalog.manage')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'Removed a product image.' })
  @ApiResponse({ status: 404, standardSchema: sharedErrorSchema })
  removeImage(@Param({ schema: imageParamSchema }) params: z.output<typeof imageParamSchema>) {
    return this.catalog.removeImage(params.productId, params.imageId);
  }

  @Patch('products/:productId/images/order')
  @RequirePermission('catalog.manage')
  @ApiBody({
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['imageIds'],
      properties: {
        imageIds: {
          type: 'array',
          minItems: 1,
          maxItems: 100,
          uniqueItems: true,
          items: { type: 'string', format: 'uuid' },
        },
      },
    },
  })
  @ApiOkResponse({ standardSchema: z.array(imageResponse) })
  @ApiResponse({ status: 400, standardSchema: sharedErrorSchema })
  @ApiResponse({ status: 404, standardSchema: sharedErrorSchema })
  reorderImages(
    @Param({ schema: productParamSchema }) params: z.output<typeof productParamSchema>,
    @Body({ schema: imageReorderSchema }) body: z.output<typeof imageReorderSchema>,
  ) {
    return this.catalog.reorderImages(params.productId, body.imageIds);
  }
}
