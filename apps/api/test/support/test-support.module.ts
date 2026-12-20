import { Body, Controller, Get, HttpCode, HttpStatus, Module, Post } from '@nestjs/common';
import { ApiBody, ApiOkResponse, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { TenantContextService } from '../../src/common/tenancy/tenant-context.js';
import { TenantDbService } from '../../src/infra/database/tenant-db.service.js';
import { RequirePermission } from '../../src/common/auth/require-permission.decorator.js';
import { StaffPermissionOptOut } from '../../src/common/auth/permission.guard.js';
import {
  GlobalRoute,
  CustomerAuth,
  PlatformRoute,
  StaffRoute,
  StorefrontRoute,
} from '../../src/common/tenancy/route-scope.decorators.js';

const storefrontProfileSchema = z.strictObject({
  name: z.string(),
  contactEmail: z.string().nullable(),
});
const storefrontWriteSchema = z.strictObject({ contactEmail: z.string().email() });
const storefrontWriteResponseSchema = z.strictObject({ updated: z.number().int() });

const echoSchema = z.strictObject({
  name: z.string().trim().min(1).max(50),
  quantity: z.number().int().min(1).max(100),
});

@ApiTags('_e2e')
@Controller('_test')
@GlobalRoute()
class TestSupportController {
  @Post('echo')
  @HttpCode(HttpStatus.OK)
  @ApiBody({
    schema: {
      type: 'object',
      required: ['name', 'quantity'],
      additionalProperties: false,
      properties: {
        name: { type: 'string', minLength: 1, maxLength: 50 },
        quantity: { type: 'integer', minimum: 1, maximum: 100 },
      },
    },
  })
  @ApiOkResponse({
    schema: {
      type: 'object',
      required: ['name', 'quantity'],
      properties: {
        name: { type: 'string' },
        quantity: { type: 'integer' },
      },
    },
  })
  echo(
    @Body({ schema: echoSchema }) body: z.output<typeof echoSchema>,
  ): z.output<typeof echoSchema> {
    return body;
  }

  @Get('limited')
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @ApiOkResponse({ schema: { type: 'object', properties: { ok: { type: 'boolean' } } } })
  getLimited(): { ok: true } {
    return { ok: true };
  }

  @Get('storefront-limited')
  @StorefrontRoute()
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  storefrontLimited(): { ok: true } {
    return { ok: true };
  }

  @Get('whoami')
  @StorefrontRoute()
  whoAmI(): { slug: string } {
    return { slug: this.tenantContext.requireStore().slug };
  }

  @Get('storefront-profile')
  @StorefrontRoute()
  @ApiOkResponse({ standardSchema: storefrontProfileSchema })
  async storefrontProfile(): Promise<z.output<typeof storefrontProfileSchema>> {
    const store = this.tenantContext.requireStore();
    const settings = await this.tenantDb.db.storeSettings.findFirst({
      select: { contactEmail: true },
    });
    return { name: store.name, contactEmail: settings?.contactEmail ?? null };
  }

  @Post('storefront-write')
  @HttpCode(HttpStatus.OK)
  @StorefrontRoute()
  @ApiBody({
    schema: {
      type: 'object',
      required: ['contactEmail'],
      additionalProperties: false,
      properties: { contactEmail: { type: 'string', format: 'email' } },
    },
  })
  @ApiOkResponse({ standardSchema: storefrontWriteResponseSchema })
  async storefrontWrite(
    @Body({ schema: storefrontWriteSchema }) body: z.output<typeof storefrontWriteSchema>,
  ): Promise<z.output<typeof storefrontWriteResponseSchema>> {
    const result = await this.tenantDb.db.storeSettings.updateMany({
      data: { contactEmail: body.contactEmail },
    });
    return { updated: result.count };
  }

  @Get('my-settings')
  @StorefrontRoute()
  mySettings(): Promise<{ contactEmail: string | null } | null> {
    return this.tenantDb.db.storeSettings.findFirst({
      select: { contactEmail: true },
    });
  }

  @Get('all-domains')
  @StorefrontRoute()
  allDomains(): Promise<{ host: string }[]> {
    return this.tenantDb.db.storeDomain.findMany({
      select: { host: true },
    });
  }

  @Get('global-access')
  @StorefrontRoute()
  globalAccess(): unknown {
    return Reflect.get(this.tenantDb.db, 'store');
  }

  @Get('raw-access')
  @StorefrontRoute()
  rawAccess(): unknown {
    return Reflect.get(this.tenantDb.db, '$queryRaw');
  }

  @Get('staff-only')
  @StaffRoute({ allowNoActiveStore: true })
  @StaffPermissionOptOut('staff_auth_route')
  staffOnly(): { ok: true } {
    return { ok: true };
  }

  @Get('staff-protected')
  @StaffRoute()
  @RequirePermission('catalog.manage')
  staffProtected(): { userId: string; storeId: string; role: string | null } {
    const staff = this.tenantContext.requireStaff();
    return {
      userId: staff.userId,
      storeId: this.tenantContext.requireStore().id,
      role: staff.role,
    };
  }

  @Get('staff-catalog')
  @StaffRoute()
  @RequirePermission('catalog.manage')
  staffCatalog(): unknown {
    return this.tenantContext.requireStore();
  }

  @Get('staff-refund')
  @StaffRoute()
  @RequirePermission('orders.refund')
  staffRefund(): { ok: true } {
    return { ok: true };
  }

  @Get('staff-no-store-ok')
  @StaffRoute({ allowNoActiveStore: true })
  @StaffPermissionOptOut('staff_auth_route')
  staffNoStoreOk(): { ok: true } {
    return { ok: true };
  }

  @Get('customer-store-profile')
  @StorefrontRoute()
  @CustomerAuth()
  customerStoreProfile(): unknown {
    return this.tenantContext.requireStore();
  }

  @Get('platform-only')
  @PlatformRoute()
  @RequirePermission('platform.stores.read')
  platformOnly(): { ok: true } {
    return { ok: true };
  }

  @Get('boom')
  @ApiOkResponse({ schema: { type: 'object' } })
  boom(): never {
    throw new Error('password=hunter2 and password=secret at /srv/app/secret.ts');
  }

  constructor(
    private readonly tenantContext: TenantContextService,
    private readonly tenantDb: TenantDbService,
  ) {}
}

const staffExampleResponseSchema = z.strictObject({
  storeId: z.string().uuid(),
  role: z.enum(['OWNER', 'ADMIN', 'STAFF']).nullable(),
  isPlatformAdmin: z.boolean(),
});

@ApiTags('staff')
@ApiSecurity('StaffBearer')
@Controller('staff')
class TestStaffExampleController {
  constructor(private readonly tenantContext: TenantContextService) {}

  @Get('example')
  @StaffRoute()
  @RequirePermission('catalog.manage')
  @ApiOkResponse({ standardSchema: staffExampleResponseSchema })
  example(): z.output<typeof staffExampleResponseSchema> {
    const store = this.tenantContext.requireStore();
    const staff = this.tenantContext.requireStaff();
    return { storeId: store.id, role: staff.role, isPlatformAdmin: staff.isPlatformAdmin };
  }
}

@Module({ controllers: [TestSupportController, TestStaffExampleController] })
export class TestSupportModule {}
