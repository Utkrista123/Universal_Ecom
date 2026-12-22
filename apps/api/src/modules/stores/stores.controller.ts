import { Controller, Get, Res } from '@nestjs/common';
import { ApiOkResponse, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { z } from 'zod';
import { TenantContextService } from '../../common/tenancy/tenant-context.js';
import { StorefrontRoute } from '../../common/tenancy/route-scope.decorators.js';

const storeProfileResponseSchema = z.strictObject({
  slug: z.string(),
  name: z.string(),
  currency: z.string(),
  timezone: z.string(),
  defaultLocale: z.string(),
  settings: z.strictObject({
    contactEmail: z.string().nullable(),
    contactPhone: z.string().nullable(),
    primaryColor: z.string().nullable(),
    logoUrl: z.string().nullable(),
    supportedLocales: z.array(z.string()),
  }),
});

const sharedErrorSchema = z.strictObject({
  error: z.strictObject({
    code: z.string(),
    message: z.string(),
    requestId: z.string(),
  }),
});

type StoreProfileResponse = z.infer<typeof storeProfileResponseSchema>;

@ApiTags('stores')
@Controller('store')
export class StoresController {
  constructor(private readonly tenantContext: TenantContextService) {}

  @Get()
  @StorefrontRoute()
  @ApiOkResponse({ standardSchema: storeProfileResponseSchema })
  @ApiResponse({
    status: 401,
    description: 'A valid store key is required.',
    standardSchema: sharedErrorSchema,
  })
  @ApiResponse({
    status: 403,
    description: 'This store is currently unavailable.',
    standardSchema: sharedErrorSchema,
  })
  getStoreProfile(@Res({ passthrough: true }) response: Response): StoreProfileResponse {
    // The response depends on the key; relax caching only with proper cache headers later.
    response.setHeader('Cache-Control', 'no-store');
    response.vary('X-Store-Key');

    const { slug, name, currency, timezone, defaultLocale, settings } =
      this.tenantContext.requireStore();
    const { contactEmail, contactPhone, primaryColor, logoUrl, supportedLocales } = settings;
    return {
      slug,
      name,
      currency,
      timezone,
      defaultLocale,
      settings: { contactEmail, contactPhone, primaryColor, logoUrl, supportedLocales },
    };
  }
}
