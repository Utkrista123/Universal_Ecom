import { Controller, Get, Headers, Param, Query } from '@nestjs/common';
import { ApiHeader, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { StorefrontRoute } from '../../common/tenancy/route-scope.decorators.js';
import { checkoutError, noQuery } from './checkout.schemas.js';
import { liveOrder, orderParams } from './order-read.schemas.js';
import { OrderReadService } from './order-read.service.js';

@ApiTags('checkout')
@StorefrontRoute()
@Controller('checkout/orders')
export class GuestOrdersController {
  constructor(private readonly orders: OrderReadService) {}

  @Get(':orderId')
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @ApiHeader({
    name: 'X-Order-Token',
    required: true,
    description: 'The confirmationToken from placement. Never put it in the URL.',
  })
  @ApiResponse({
    status: 200,
    standardSchema: liveOrder,
    description: 'Live receipt. No confirmation token or timeline is returned.',
  })
  @ApiResponse({ status: 400, standardSchema: checkoutError })
  @ApiResponse({ status: 401, standardSchema: checkoutError })
  @ApiResponse({ status: 403, standardSchema: checkoutError })
  @ApiResponse({
    status: 404,
    standardSchema: checkoutError,
    description: 'Unknown order, missing token and wrong token all return ORDER_NOT_FOUND.',
  })
  @ApiResponse({ status: 429, standardSchema: checkoutError })
  detail(
    @Param({ schema: orderParams }) params: { orderId: string },
    @Headers('x-order-token') token: string | undefined,
    @Query({ schema: noQuery }) _query: unknown,
  ) {
    return this.orders.getGuest(params.orderId, token);
  }
}
