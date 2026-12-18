import { Body, Controller, Get, Patch, Res } from '@nestjs/common';
import { ApiOkResponse, ApiResponse, ApiSecurity, ApiTags, ApiBody } from '@nestjs/swagger';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthContextService } from '../../common/tenancy/auth-context.service.js';
import { CustomerAuth } from '../../common/tenancy/route-scope.decorators.js';
import { StorefrontRoute } from '../../common/tenancy/route-scope.decorators.js';
import { CustomerAuthService } from '../customer-auth/customer-auth.service.js';
import { profilePatchSchema } from '../customer-auth/auth-schemas.js';

const profileSchema = z.strictObject({
  id: z.string().uuid(),
  email: z.string(),
  name: z.string(),
  phone: z.string().nullable(),
  emailVerifiedAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
});
const sharedError = z.strictObject({
  error: z.strictObject({ code: z.string(), message: z.string(), requestId: z.string() }),
});

@ApiTags('customer-account')
@Controller('customer/me')
@StorefrontRoute()
@CustomerAuth()
@ApiSecurity('CustomerBearer')
export class CustomerAccountController {
  constructor(
    private readonly auth: CustomerAuthService,
    private readonly context: AuthContextService,
  ) {}

  @Get()
  @ApiOkResponse({ standardSchema: profileSchema })
  @ApiResponse({ status: 401, standardSchema: sharedError })
  async getMe(@Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    return this.auth.getCurrent(this.context.requireCustomer().customerId);
  }

  @Patch()
  @ApiBody({
    schema: {
      type: 'object',
      properties: { name: { type: 'string' }, phone: { type: 'string', nullable: true } },
      minProperties: 1,
      additionalProperties: false,
    },
  })
  @ApiOkResponse({ standardSchema: profileSchema })
  @ApiResponse({ status: 400, standardSchema: sharedError })
  async patchMe(
    @Body({ schema: profilePatchSchema }) body: z.infer<typeof profilePatchSchema>,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    return this.auth.updateCurrent(this.context.requireCustomer().customerId, body);
  }
}
