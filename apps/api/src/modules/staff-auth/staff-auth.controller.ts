import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import {
  ApiBody,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiResponse,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import type { Request } from 'express';
import { StaffPermissionOptOut } from '../../common/auth/permission.guard.js';
import { GlobalRoute, StaffRoute } from '../../common/tenancy/route-scope.decorators.js';
import {
  staffLoginSchema,
  staffLogoutSchema,
  staffRefreshSchema,
  staffSwitchStoreSchema,
} from './staff-auth.schemas.js';
import { StaffAuthService } from './staff-auth.service.js';

const throttleLogin = { staffLogin: {} };
const throttleRefresh = { staffRefresh: {} };
const throttleOther = { staffOther: {} };
const sharedError = z.strictObject({
  error: z.strictObject({ code: z.string(), message: z.string(), requestId: z.string() }),
});
const membershipSchema = z.strictObject({
  storeId: z.string().uuid(),
  slug: z.string(),
  name: z.string(),
  role: z.enum(['OWNER', 'ADMIN', 'STAFF']),
  storeStatus: z.enum(['ACTIVE', 'SUSPENDED']),
});
const tokenFields = z.strictObject({
  tokenType: z.literal('Bearer'),
  accessToken: z.string(),
  accessTokenExpiresAt: z.string().datetime(),
  refreshToken: z.string(),
  refreshTokenExpiresAt: z.string().datetime(),
});
const loginResponse = tokenFields.extend({
  memberships: z.array(membershipSchema),
  activeStoreId: z.string().uuid().nullable(),
});
const switchResponse = z.strictObject({
  accessToken: z.string(),
  accessTokenExpiresAt: z.string().datetime(),
  activeStore: z.strictObject({
    id: z.string().uuid(),
    slug: z.string(),
    name: z.string(),
    status: z.enum(['ACTIVE', 'SUSPENDED']),
  }),
});
const meResponse = z.strictObject({
  user: z.strictObject({ id: z.string().uuid(), email: z.string(), name: z.string() }),
  memberships: z.array(membershipSchema),
  activeStore: z
    .strictObject({
      id: z.string().uuid(),
      slug: z.string(),
      name: z.string(),
      status: z.enum(['ACTIVE', 'SUSPENDED']),
    })
    .nullable(),
  role: z.enum(['OWNER', 'ADMIN', 'STAFF']).nullable(),
  permissions: z.array(
    z.enum([
      'store.create_suspend',
      'store.settings_payments',
      'staff.manage',
      'catalog.manage',
      'orders.fulfil',
      'orders.refund',
    ]),
  ),
});

@ApiTags('staff-auth')
@Controller('staff/auth')
export class StaffAuthController {
  constructor(private readonly auth: StaffAuthService) {}

  @Post('login')
  @GlobalRoute()
  @Throttle(throttleLogin)
  @HttpCode(HttpStatus.OK)
  @ApiBody({
    schema: {
      type: 'object',
      required: ['email', 'password'],
      additionalProperties: false,
      properties: {
        email: { type: 'string', format: 'email', maxLength: 320 },
        password: { type: 'string', format: 'password' },
      },
    },
  })
  @ApiOkResponse({ standardSchema: loginResponse })
  @ApiResponse({ status: 400, standardSchema: sharedError })
  @ApiResponse({ status: 401, standardSchema: sharedError })
  @ApiResponse({ status: 429, standardSchema: sharedError })
  login(@Body({ schema: staffLoginSchema }) body: z.output<typeof staffLoginSchema>) {
    return this.auth.login(body.email, body.password);
  }

  @Post('refresh')
  @GlobalRoute()
  @Throttle(throttleRefresh)
  @HttpCode(HttpStatus.OK)
  @ApiBody({
    schema: {
      type: 'object',
      required: ['refreshToken'],
      additionalProperties: false,
      properties: { refreshToken: { type: 'string' } },
    },
  })
  @ApiOkResponse({ standardSchema: tokenFields })
  @ApiResponse({ status: 400, standardSchema: sharedError })
  @ApiResponse({ status: 401, standardSchema: sharedError })
  @ApiResponse({ status: 429, standardSchema: sharedError })
  refresh(@Body({ schema: staffRefreshSchema }) body: z.output<typeof staffRefreshSchema>) {
    return this.auth.refresh(body.refreshToken);
  }

  @Post('logout')
  @GlobalRoute()
  @Throttle(throttleOther)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBody({
    schema: {
      type: 'object',
      required: ['refreshToken'],
      additionalProperties: false,
      properties: { refreshToken: { type: 'string' } },
    },
  })
  @ApiNoContentResponse()
  @ApiResponse({ status: 400, standardSchema: sharedError })
  @ApiResponse({ status: 429, standardSchema: sharedError })
  logout(
    @Body({ schema: staffLogoutSchema }) body: z.output<typeof staffLogoutSchema>,
  ): Promise<void> {
    return this.auth.logout(body.refreshToken);
  }

  @Post('switch-store')
  @StaffRoute({ allowNoActiveStore: true })
  @StaffPermissionOptOut('staff_auth_route')
  @Throttle(throttleOther)
  @ApiSecurity('StaffBearer')
  @HttpCode(HttpStatus.OK)
  @ApiBody({
    schema: {
      type: 'object',
      required: ['storeId'],
      additionalProperties: false,
      properties: { storeId: { type: 'string', format: 'uuid' } },
    },
  })
  @ApiOkResponse({ standardSchema: switchResponse })
  @ApiResponse({ status: 400, standardSchema: sharedError })
  @ApiResponse({ status: 401, standardSchema: sharedError })
  @ApiResponse({ status: 403, standardSchema: sharedError })
  @ApiResponse({ status: 429, standardSchema: sharedError })
  switchStore(
    @Body({ schema: staffSwitchStoreSchema }) body: z.output<typeof staffSwitchStoreSchema>,
    @Req() request: Request,
  ) {
    return this.auth.switchStore(body.storeId, (request as Request & { id?: string }).id ?? null);
  }

  @Get('me')
  @StaffRoute({ allowNoActiveStore: true })
  @StaffPermissionOptOut('staff_auth_route')
  @Throttle(throttleOther)
  @ApiSecurity('StaffBearer')
  @ApiOkResponse({ standardSchema: meResponse })
  @ApiResponse({ status: 401, standardSchema: sharedError })
  @ApiResponse({ status: 429, standardSchema: sharedError })
  me() {
    return this.auth.me();
  }
}
