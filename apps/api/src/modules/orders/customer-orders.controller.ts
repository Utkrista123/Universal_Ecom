import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CustomerAuth, StorefrontRoute } from '../../common/tenancy/route-scope.decorators.js';
import { checkoutError, noQuery } from './checkout.schemas.js';
import { OrderReadService } from './order-read.service.js';
import {
  customerOrder,
  customerOrderPage,
  orderListQuery,
  orderParams,
  type OrderListQuery,
} from './order-read.schemas.js';

@ApiTags('customer-orders')
@StorefrontRoute()
@CustomerAuth()
@ApiResponse({
  status: 400,
  standardSchema: checkoutError,
  description: 'Invalid input or INVALID_CURSOR.',
})
@ApiResponse({ status: 401, standardSchema: checkoutError })
@ApiResponse({ status: 403, standardSchema: checkoutError })
@ApiResponse({ status: 404, standardSchema: checkoutError, description: 'ORDER_NOT_FOUND.' })
@ApiResponse({ status: 429, standardSchema: checkoutError })
@Controller('customer/orders')
export class CustomerOrdersController {
  constructor(private readonly orders: OrderReadService) {}

  @Get()
  @ApiOperation({ security: [{ StoreKey: [], CustomerBearer: [] }] })
  @ApiQuery({
    name: 'cursor',
    required: false,
    type: String,
    description: 'Opaque nextCursor from the previous page.',
  })
  @ApiResponse({ status: 200, standardSchema: customerOrderPage })
  list(@Query({ schema: orderListQuery }) query: OrderListQuery) {
    return this.orders.listCustomer(query);
  }

  @Get(':orderId')
  @ApiOperation({ security: [{ StoreKey: [], CustomerBearer: [] }] })
  @ApiResponse({
    status: 200,
    standardSchema: customerOrder,
    description: 'Live statuses and customer-safe timeline.',
  })
  detail(
    @Param({ schema: orderParams }) params: { orderId: string },
    @Query({ schema: noQuery }) _query: unknown,
  ) {
    return this.orders.getCustomer(params.orderId);
  }
}
