import { Body, Controller, HttpCode, HttpStatus, Post, Res } from '@nestjs/common';
import {
  ApiBody,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiResponse,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { z } from 'zod';
import { CustomerAuth } from '../../common/tenancy/route-scope.decorators.js';
import { StorefrontRoute } from '../../common/tenancy/route-scope.decorators.js';
import { AuthContextService } from '../../common/tenancy/auth-context.service.js';
import { CustomerAuthService } from './customer-auth.service.js';
import {
  changePasswordSchema,
  loginSchema,
  logoutSchema,
  refreshSchema,
  registrationSchema,
} from './auth-schemas.js';

const authThrottle = {
  default: {
    limit: () => Number(process.env.AUTH_RATE_LIMIT_MAX ?? 10),
    ttl: () => Number(process.env.AUTH_RATE_LIMIT_TTL_SECONDS ?? 60) * 1000,
  },
};
const tokenResponse = z.strictObject({
  tokenType: z.literal('Bearer'),
  accessToken: z.string(),
  accessTokenExpiresAt: z.string().datetime(),
  refreshToken: z.string(),
  refreshTokenExpiresAt: z.string().datetime(),
  customer: z.strictObject({ id: z.string().uuid(), email: z.string(), name: z.string() }),
});
const sharedError = z.strictObject({
  error: z.strictObject({ code: z.string(), message: z.string(), requestId: z.string() }),
});

@ApiTags('customer-auth')
@Controller('customer/auth')
@StorefrontRoute()
export class CustomerAuthController {
  constructor(
    private readonly auth: CustomerAuthService,
    private readonly context: AuthContextService,
  ) {}

  @Post('register')
  @Throttle(authThrottle)
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        email: { type: 'string', format: 'email' },
        password: { type: 'string', format: 'password' },
        name: { type: 'string' },
        phone: { type: 'string' },
      },
      required: ['email', 'password', 'name'],
      additionalProperties: false,
    },
  })
  @ApiCreatedResponse({ standardSchema: tokenResponse })
  @ApiResponse({ status: 400, standardSchema: sharedError })
  @ApiResponse({ status: 409, standardSchema: sharedError })
  @ApiResponse({ status: 429, standardSchema: sharedError })
  async register(
    @Body({ schema: registrationSchema }) body: z.infer<typeof registrationSchema>,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.auth.register(body);
    this.noStore(response);
    return result;
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @Throttle(authThrottle)
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        email: { type: 'string', format: 'email' },
        password: { type: 'string', format: 'password' },
      },
      required: ['email', 'password'],
      additionalProperties: false,
    },
  })
  @ApiOkResponse({ standardSchema: tokenResponse })
  @ApiResponse({ status: 400, standardSchema: sharedError })
  @ApiResponse({ status: 401, standardSchema: sharedError })
  @ApiResponse({ status: 429, standardSchema: sharedError })
  async login(
    @Body({ schema: loginSchema }) body: z.infer<typeof loginSchema>,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.auth.login(body.email, body.password);
    this.noStore(response);
    return result;
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @Throttle(authThrottle)
  @ApiBody({
    schema: {
      type: 'object',
      properties: { refreshToken: { type: 'string' } },
      required: ['refreshToken'],
      additionalProperties: false,
    },
  })
  @ApiOkResponse({ standardSchema: tokenResponse })
  @ApiResponse({ status: 400, standardSchema: sharedError })
  @ApiResponse({ status: 401, standardSchema: sharedError })
  @ApiResponse({ status: 429, standardSchema: sharedError })
  async refresh(
    @Body({ schema: refreshSchema }) body: z.infer<typeof refreshSchema>,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.auth.refresh(body.refreshToken);
    this.noStore(response);
    return result;
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Throttle(authThrottle)
  @ApiBody({
    schema: {
      type: 'object',
      properties: { refreshToken: { type: 'string' } },
      required: ['refreshToken'],
      additionalProperties: false,
    },
  })
  @ApiNoContentResponse()
  @ApiResponse({ status: 400, standardSchema: sharedError })
  @ApiResponse({ status: 429, standardSchema: sharedError })
  async logout(@Body({ schema: logoutSchema }) body: z.infer<typeof logoutSchema>): Promise<void> {
    await this.auth.logout(body.refreshToken);
  }

  @Post('logout-all')
  @Throttle(authThrottle)
  @HttpCode(HttpStatus.NO_CONTENT)
  @CustomerAuth()
  @ApiSecurity('CustomerBearer')
  @ApiNoContentResponse()
  @ApiResponse({ status: 401, standardSchema: sharedError })
  @ApiResponse({ status: 429, standardSchema: sharedError })
  async logoutAll(): Promise<void> {
    await this.auth.logoutAll(this.context.requireCustomer().customerId);
  }

  @Post('change-password')
  @Throttle(authThrottle)
  @HttpCode(HttpStatus.NO_CONTENT)
  @CustomerAuth()
  @ApiSecurity('CustomerBearer')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        currentPassword: { type: 'string', format: 'password' },
        newPassword: { type: 'string', format: 'password' },
      },
      required: ['currentPassword', 'newPassword'],
      additionalProperties: false,
    },
  })
  @ApiNoContentResponse()
  @ApiResponse({ status: 400, standardSchema: sharedError })
  @ApiResponse({ status: 401, standardSchema: sharedError })
  @ApiResponse({ status: 429, standardSchema: sharedError })
  async changePassword(
    @Body({ schema: changePasswordSchema }) body: z.infer<typeof changePasswordSchema>,
  ): Promise<void> {
    const customer = this.context.requireCustomer();
    await this.auth.changePassword(
      customer.customerId,
      customer.familyId,
      body.currentPassword,
      body.newPassword,
    );
  }

  private noStore(response: Response): void {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Pragma', 'no-cache');
  }
}
