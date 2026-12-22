import { Body, Controller, Get, Param, Patch, Query } from '@nestjs/common';
import { ApiQuery, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { RequirePermission } from '../../common/auth/require-permission.decorator.js';
import { StaffRoute } from '../../common/tenancy/route-scope.decorators.js';
import { checkoutError, noQuery } from './checkout.schemas.js';
import { OrderReadService } from './order-read.service.js';
import { OrderManagementService } from './order-management.service.js';
import {
  fulfilmentBody,
  orderParams,
  staffOrder,
  staffOrderListQuery,
  staffOrderPage,
  type FulfilmentBody,
  type StaffOrderListQuery,
} from './order-read.schemas.js';

@ApiTags('staff-orders')
@StaffRoute()
@RequirePermission('orders.fulfil')
@ApiSecurity('StaffBearer')
@ApiResponse({
  status: 400,
  standardSchema: checkoutError,
  description: 'Invalid input or INVALID_CURSOR.',
})
@ApiResponse({ status: 401, standardSchema: checkoutError })
@ApiResponse({ status: 403, standardSchema: checkoutError })
@ApiResponse({ status: 404, standardSchema: checkoutError, description: 'ORDER_NOT_FOUND.' })
@ApiResponse({ status: 429, standardSchema: checkoutError })
@Controller('staff/orders')
export class StaffOrdersController {
  constructor(
    private readonly orders: OrderReadService,
    private readonly management: OrderManagementService,
  ) {}

  @Get()
  @ApiQuery({
    name: 'cursor',
    required: false,
    type: String,
    description: 'Opaque nextCursor. Keep the same filters on subsequent pages.',
  })
  @ApiResponse({ status: 200, standardSchema: staffOrderPage })
  list(@Query({ schema: staffOrderListQuery }) query: StaffOrderListQuery) {
    return this.orders.listStaff(query);
  }

  @Get(':orderId')
  @ApiResponse({ status: 200, standardSchema: staffOrder })
  detail(
    @Param({ schema: orderParams }) params: { orderId: string },
    @Query({ schema: noQuery }) _query: unknown,
  ) {
    return this.orders.getStaff(params.orderId);
  }

  @Patch(':orderId/fulfilment')
  @ApiResponse({ status: 200, standardSchema: staffOrder })
  @ApiResponse({
    status: 409,
    standardSchema: checkoutError,
    description: 'INVALID_ORDER_TRANSITION or ORDER_STATE_CHANGED.',
  })
  @ApiResponse({
    status: 503,
    standardSchema: checkoutError,
    description: 'RESTOCK_FAILED rolls back the entire change.',
  })
  change(
    @Param({ schema: orderParams }) params: { orderId: string },
    @Query({ schema: noQuery }) _query: unknown,
    @Body({ schema: fulfilmentBody }) body: FulfilmentBody,
  ) {
    return this.management.changeFulfilment(params.orderId, body);
  }
}
