import { Body, Controller, Headers, Post, Query, Res } from '@nestjs/common';
import { ApiHeader, ApiResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import {
  OptionalCustomerAuth,
  StorefrontRoute,
} from '../../common/tenancy/route-scope.decorators.js';
import {
  checkoutBody,
  checkoutError,
  noQuery,
  receipt,
  type CheckoutBody,
} from './checkout.schemas.js';
import { CheckoutService } from './checkout.service.js';

@ApiTags('checkout')
@StorefrontRoute()
@OptionalCustomerAuth()
@ApiSecurity({ StoreKey: [], CustomerBearer: [] })
@Controller('checkout')
export class CheckoutController {
  constructor(private readonly checkout: CheckoutService) {}
  @Post('orders')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiHeader({ name: 'X-Cart-Token', required: true })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    schema: { type: 'string', pattern: '^[A-Za-z0-9_:.-]{8,128}$' },
  })
  @ApiHeader({
    name: 'Authorization',
    required: false,
    description: 'Customer bearer token, required for customer-owned carts.',
  })
  @ApiResponse({
    status: 201,
    description: 'Original COD placement receipt.',
    standardSchema: receipt,
  })
  @ApiResponse({
    status: 200,
    description: 'Original placement receipt on retry.',
    headers: { 'Idempotent-Replayed': { schema: { type: 'string', enum: ['true'] } } },
    standardSchema: receipt,
  })
  @ApiResponse({ status: 400, standardSchema: checkoutError })
  @ApiResponse({ status: 401, standardSchema: checkoutError })
  @ApiResponse({ status: 403, standardSchema: checkoutError })
  @ApiResponse({ status: 404, standardSchema: checkoutError })
  @ApiResponse({ status: 409, standardSchema: checkoutError })
  @ApiResponse({ status: 429, standardSchema: checkoutError })
  @ApiResponse({ status: 503, standardSchema: checkoutError })
  async place(
    @Headers('x-cart-token') token: string | undefined,
    @Headers('idempotency-key') key: string | undefined,
    @Query({ schema: noQuery }) _query: unknown,
    @Body({ schema: checkoutBody }) body: CheckoutBody,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.checkout.place(token, key, body);
    if (result.replayed) response.status(200).setHeader('Idempotent-Replayed', 'true');
    return result.body;
  }
}
