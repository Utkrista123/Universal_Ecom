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
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiBody,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiResponse,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { z } from 'zod';
import { Throttle } from '@nestjs/throttler';
import { PlatformRoute } from '../../common/tenancy/route-scope.decorators.js';
import { RequirePermission } from '../../common/auth/require-permission.decorator.js';
import { StoreAdminGlobalService } from '../../infra/database/store-admin-global.service.js';
import type { PlatformAuditFilter } from '../../infra/database/store-admin-global.service.js';
import {
  decodeAuditCursor,
  createKeySchema,
  createStoreSchema,
  addDomainSchema,
  storeIdParamSchema,
  storeListSchema,
  storeStatusSchema,
  domainIdParamSchema,
  keyIdParamSchema,
  auditListSchema,
} from './platform-admin.schemas.js';

const sharedError = z.strictObject({
  error: z.strictObject({ code: z.string(), message: z.string(), requestId: z.string() }),
});
const storeView = z.strictObject({
  id: z.string().uuid(),
  slug: z.string(),
  name: z.string(),
  status: z.enum(['ACTIVE', 'SUSPENDED']),
  currency: z.string(),
  timezone: z.string(),
  defaultLocale: z.string(),
  createdAt: z.iso.datetime(),
});
const domainView = z.strictObject({
  id: z.string().uuid(),
  storeId: z.string().uuid(),
  host: z.string(),
  isPrimary: z.boolean(),
  verifiedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
const settingsView = z.strictObject({
  id: z.string().uuid(),
  storeId: z.string().uuid(),
  contactEmail: z.string().nullable(),
  contactPhone: z.string().nullable(),
  primaryColor: z.string().nullable(),
  logoUrl: z.string().nullable(),
  supportedLocales: z.array(z.string()),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
const keyView = z.strictObject({
  id: z.string().uuid(),
  name: z.string(),
  keyPrefix: z.string(),
  createdAt: z.iso.datetime(),
});
const auditView = z.strictObject({
  id: z.string().uuid(),
  createdAt: z.iso.datetime(),
  actorUserId: z.string().uuid().nullable(),
  storeId: z.string().uuid().nullable(),
  action: z.string(),
  targetType: z.string(),
  targetId: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  requestId: z.string().nullable(),
});
const pageResponse = <T extends z.ZodType>(item: T) =>
  z.strictObject({ items: z.array(item), nextCursor: z.string().nullable() });

@ApiTags('platform')
@ApiSecurity('StaffBearer')
@PlatformRoute()
@Controller('platform')
export class PlatformAdminController {
  constructor(private readonly admin: StoreAdminGlobalService) {}
  private actor(request: Request) {
    return (request as Request & { staff?: { userId: string } }).staff?.userId ?? '';
  }
  private requestId(request: Request) {
    return (request as Request & { id?: string }).id ?? null;
  }

  @Get('stores')
  @Throttle({ platformRead: {} })
  @RequirePermission('platform.stores.read')
  @ApiOkResponse({
    description: 'Cursor-paginated stores.',
    standardSchema: pageResponse(storeView),
  })
  @ApiResponse({ status: 400, standardSchema: sharedError })
  listStores(@Query({ schema: storeListSchema }) query: z.output<typeof storeListSchema>) {
    return this.admin.listStores(query.cursor, query.limit);
  }

  @Get('stores/:storeId')
  @Throttle({ platformRead: {} })
  @RequirePermission('platform.stores.read')
  @ApiOkResponse({
    description: 'Store profile, settings, and domains.',
    standardSchema: storeView.extend({
      domains: z.array(domainView),
      settings: settingsView.nullable(),
    }),
  })
  @ApiNotFoundResponse({ standardSchema: sharedError })
  async getStore(
    @Param({ schema: storeIdParamSchema }) params: z.output<typeof storeIdParamSchema>,
  ) {
    const store = await this.admin.getStore(params.storeId);
    if (!store) throw new NotFoundException('Store not found.', { errorCode: 'NOT_FOUND' });
    return store;
  }

  @Post('stores')
  @Throttle({ platformWrite: {} })
  @RequirePermission('store.create_suspend')
  @ApiBody({
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['slug', 'name', 'currency', 'timezone', 'defaultLocale', 'keyName'],
      properties: {
        slug: { type: 'string' },
        name: { type: 'string' },
        currency: { type: 'string', enum: ['NPR', 'USD', 'INR', 'EUR', 'GBP'] },
        timezone: { type: 'string' },
        defaultLocale: { type: 'string', enum: ['en', 'ne'] },
        domain: { type: 'string' },
        keyName: { type: 'string' },
      },
    },
  })
  @ApiCreatedResponse({
    description: 'Store and first API key. Plaintext key is returned once.',
    standardSchema: z.strictObject({ store: storeView, apiKey: keyView, plaintextKey: z.string() }),
  })
  @ApiResponse({ status: 409, standardSchema: sharedError })
  createStore(
    @Body({ schema: createStoreSchema }) body: z.output<typeof createStoreSchema>,
    @Req() request: Request,
  ) {
    return this.admin.createStore({
      ...body,
      actorUserId: this.actor(request),
      requestId: this.requestId(request),
    });
  }

  @Patch('stores/:storeId/status')
  @Throttle({ platformWrite: {} })
  @RequirePermission('store.create_suspend')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['status'],
      additionalProperties: false,
      properties: { status: { type: 'string', enum: ['ACTIVE', 'SUSPENDED'] } },
    },
  })
  @ApiOkResponse({ description: 'Updated store status.', standardSchema: storeView })
  @ApiNotFoundResponse({ standardSchema: sharedError })
  setStatus(
    @Param({ schema: storeIdParamSchema }) params: z.output<typeof storeIdParamSchema>,
    @Body({ schema: storeStatusSchema }) body: z.output<typeof storeStatusSchema>,
    @Req() request: Request,
  ) {
    return this.admin.setStoreStatus(
      params.storeId,
      body.status,
      this.actor(request),
      this.requestId(request),
    );
  }

  @Post('stores/:storeId/domains')
  @Throttle({ platformWrite: {} })
  @RequirePermission('platform.domains.manage')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['host'],
      additionalProperties: false,
      properties: { host: { type: 'string' } },
    },
  })
  @ApiCreatedResponse({
    description: 'Added domain; first domain becomes primary.',
    standardSchema: domainView,
  })
  addDomain(
    @Param({ schema: storeIdParamSchema }) params: z.output<typeof storeIdParamSchema>,
    @Body({ schema: addDomainSchema }) body: z.output<typeof addDomainSchema>,
    @Req() request: Request,
  ) {
    return this.admin.addDomain(
      params.storeId,
      body.host,
      this.actor(request),
      this.requestId(request),
    );
  }

  @Delete('stores/:storeId/domains/:domainId')
  @Throttle({ platformWrite: {} })
  @RequirePermission('platform.domains.manage')
  @HttpCode(204)
  @ApiResponse({ status: 204, description: 'Domain removed.' })
  @ApiNotFoundResponse({ standardSchema: sharedError })
  removeDomain(
    @Param({ schema: domainIdParamSchema }) params: z.output<typeof domainIdParamSchema>,
    @Req() request: Request,
  ) {
    return this.admin.removeDomain(
      params.storeId,
      params.domainId,
      this.actor(request),
      this.requestId(request),
    );
  }

  @Patch('stores/:storeId/domains/:domainId/primary')
  @Throttle({ platformWrite: {} })
  @RequirePermission('platform.domains.manage')
  @ApiOkResponse({
    description: 'Promoted primary domain.',
    standardSchema: z.strictObject({
      id: z.string().uuid(),
      host: z.string(),
      isPrimary: z.boolean(),
    }),
  })
  @ApiNotFoundResponse({ standardSchema: sharedError })
  setPrimary(
    @Param({ schema: domainIdParamSchema }) params: z.output<typeof domainIdParamSchema>,
    @Req() request: Request,
  ) {
    return this.admin.setPrimaryDomain(
      params.storeId,
      params.domainId,
      this.actor(request),
      this.requestId(request),
    );
  }

  @Get('stores/:storeId/api-keys')
  @Throttle({ platformRead: {} })
  @RequirePermission('platform.keys.manage')
  @ApiOkResponse({
    description: 'Key metadata only; plaintext and hashes are never returned.',
    standardSchema: z.array(
      keyView.extend({
        lastUsedAt: z.iso.datetime().nullable(),
        revokedAt: z.iso.datetime().nullable(),
      }),
    ),
  })
  listKeys(@Param({ schema: storeIdParamSchema }) params: z.output<typeof storeIdParamSchema>) {
    return this.admin.listApiKeys(params.storeId);
  }

  @Post('stores/:storeId/api-keys')
  @Throttle({ platformWrite: {} })
  @RequirePermission('platform.keys.manage')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['name'],
      additionalProperties: false,
      properties: { name: { type: 'string' } },
    },
  })
  @ApiCreatedResponse({
    description: 'New API key. Plaintext is returned once.',
    standardSchema: z.strictObject({ apiKey: keyView, plaintextKey: z.string() }),
  })
  createKey(
    @Param({ schema: storeIdParamSchema }) params: z.output<typeof storeIdParamSchema>,
    @Body({ schema: createKeySchema }) body: z.output<typeof createKeySchema>,
    @Req() request: Request,
  ) {
    return this.admin.createApiKey(
      params.storeId,
      body.name,
      this.actor(request),
      this.requestId(request),
    );
  }

  @Delete('stores/:storeId/api-keys/:keyId')
  @Throttle({ platformWrite: {} })
  @RequirePermission('platform.keys.manage')
  @HttpCode(204)
  @ApiResponse({ status: 204, description: 'Key revoked.' })
  @ApiNotFoundResponse({ standardSchema: sharedError })
  revokeKey(
    @Param({ schema: keyIdParamSchema }) params: z.output<typeof keyIdParamSchema>,
    @Req() request: Request,
  ) {
    return this.admin.revokeApiKey(
      params.storeId,
      params.keyId,
      this.actor(request),
      this.requestId(request),
    );
  }

  @Get('audit-logs')
  @Throttle({ platformRead: {} })
  @RequirePermission('platform.audit.read')
  @ApiOkResponse({
    description: 'Filtered append-only audit records.',
    standardSchema: pageResponse(auditView),
  })
  @ApiResponse({ status: 400, standardSchema: sharedError })
  listAudit(@Query({ schema: auditListSchema }) query: z.output<typeof auditListSchema>) {
    return this.admin.listAuditLogs({
      ...query,
      action: query.action as PlatformAuditFilter['action'],
      from: query.from ? new Date(query.from) : undefined,
      to: query.to ? new Date(query.to) : undefined,
      cursor: decodeAuditCursor(query.cursor),
    });
  }
}
