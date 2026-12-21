import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  applyDecorators,
} from '@nestjs/common';
import {
  ApiBody,
  ApiCreatedResponse,
  ApiHeader,
  ApiOkResponse,
  ApiParam,
  ApiResponse,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { z } from 'zod';
import {
  OptionalCustomerAuth,
  StorefrontRoute,
} from '../../common/tenancy/route-scope.decorators.js';
import { CartService } from './cart.service.js';
import {
  MAX_QUANTITY,
  addBody,
  quantityBody,
  emptyQuery,
  emptyBody,
  itemParams,
  cartResponse,
  createdResponse,
  errorSchema,
} from './cart.schemas.js';

const quantity = { type: 'integer', minimum: 1, maximum: MAX_QUANTITY } as const;
const mutationLimit = { default: { limit: 120, ttl: 60000 } };
const existingCart = () =>
  applyDecorators(
    ApiHeader({
      name: 'X-Cart-Token',
      required: true,
      description: 'Opaque token returned once by POST /cart.',
    }),
    ApiOkResponse({
      description: 'Current prices and estimated totals until checkout.',
      standardSchema: cartResponse,
    }),
    ApiResponse({ status: 404, standardSchema: errorSchema }),
  );
@ApiTags('cart')
@StorefrontRoute()
@OptionalCustomerAuth()
@ApiSecurity({ StoreKey: [], CustomerBearer: [] })
@ApiHeader({
  name: 'Authorization',
  required: false,
  description: 'Optional customer bearer token. Required for customer-owned carts.',
})
@ApiResponse({ status: 400, standardSchema: errorSchema })
@ApiResponse({ status: 401, standardSchema: errorSchema })
@ApiResponse({ status: 403, standardSchema: errorSchema })
@ApiResponse({ status: 409, standardSchema: errorSchema })
@ApiResponse({ status: 429, standardSchema: errorSchema })
@Controller('cart')
export class CartController {
  constructor(private readonly carts: CartService) {}
  @Post()
  @ApiBody({ required: false, schema: { type: 'object', additionalProperties: false } })
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @ApiCreatedResponse({
    description: 'New cart. Save the cart token now. It is only returned once.',
    standardSchema: createdResponse,
  })
  create(
    @Query({ schema: emptyQuery }) _query: unknown,
    @Body({ schema: emptyBody }) _body: unknown,
  ) {
    return this.carts.create();
  }
  @Get()
  @existingCart()
  read(
    @Headers('x-cart-token') token: string | undefined,
    @Query({ schema: emptyQuery }) _query: unknown,
  ) {
    return this.carts.read(token);
  }
  @Post('items')
  @HttpCode(200)
  @Throttle(mutationLimit)
  @existingCart()
  @ApiBody({
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['quantity', 'variantId'],
      properties: { quantity, variantId: { type: 'string', format: 'uuid' } },
    },
  })
  add(
    @Headers('x-cart-token') token: string | undefined,
    @Query({ schema: emptyQuery }) _query: unknown,
    @Body({ schema: addBody }) body: z.output<typeof addBody>,
  ) {
    return this.carts.mutate(token, { kind: 'add', ...body });
  }
  @Patch('items/:itemId')
  @Throttle(mutationLimit)
  @existingCart()
  @ApiParam({ name: 'itemId', format: 'uuid' })
  @ApiBody({
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['quantity'],
      properties: { quantity },
    },
  })
  setQuantity(
    @Headers('x-cart-token') token: string | undefined,
    @Query({ schema: emptyQuery }) _query: unknown,
    @Param({ schema: itemParams }) params: z.output<typeof itemParams>,
    @Body({ schema: quantityBody }) body: z.output<typeof quantityBody>,
  ) {
    return this.carts.mutate(token, { kind: 'set', ...params, ...body });
  }
  @Delete('items/:itemId')
  @ApiBody({ required: false, schema: { type: 'object', additionalProperties: false } })
  @Throttle(mutationLimit)
  @existingCart()
  @ApiParam({ name: 'itemId', format: 'uuid' })
  remove(
    @Headers('x-cart-token') token: string | undefined,
    @Query({ schema: emptyQuery }) _query: unknown,
    @Param({ schema: itemParams }) params: z.output<typeof itemParams>,
    @Body({ schema: emptyBody }) _body: unknown,
  ) {
    return this.carts.mutate(token, { kind: 'remove', ...params });
  }
}
