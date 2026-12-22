import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { AuthCryptoModule } from './common/auth/auth-crypto.module.js';
import { AppConfigModule } from './config/config.module.js';
import { AppConfigService } from './config/config.service.js';
import { ApiExceptionFilter } from './common/filters/api-exception.filter.js';
import { buildPinoHttpOptions } from './common/logging/pino-http-options.js';
import { GracefulShutdownService } from './common/graceful-shutdown.service.js';
import { PrismaModule } from './infra/database/prisma.module.js';
import { TenantDbModule } from './infra/database/tenant-db.module.js';
import { TenancyModule } from './common/tenancy/tenancy.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { StoresModule } from './modules/stores/stores.module.js';
import { RouteScopeGuard } from './modules/stores/route-scope.guard.js';
import { CustomerAuthGuard } from './common/auth/customer-auth.guard.js';
import { CustomerAuthModule } from './modules/customer-auth/customer-auth.module.js';
import { CustomerAccountModule } from './modules/customer-account/customer-account.module.js';
import { StaffAuthGuard } from './common/auth/staff-auth.guard.js';
import { PermissionGuard } from './common/auth/permission.guard.js';
import { StaffAuthModule } from './modules/staff-auth/staff-auth.module.js';
import { PlatformAdminModule } from './modules/platform-admin/platform-admin.module.js';
import { OrdersModule } from './modules/orders/orders.module.js';
import { CartModule } from './modules/cart/cart.module.js';
import { CatalogModule } from './modules/catalog/catalog.module.js';
import { PlatformAuthGuard } from './common/auth/platform-auth.guard.js';
import {
  appliesStaffThrottle,
  staffLoginTracker,
  staffRefreshTracker,
} from './modules/staff-auth/staff-throttle.js';
import {
  appliesPlatformThrottle,
  isPlatformThrottleRoute,
  platformIpTracker,
} from './modules/platform-admin/platform-throttle.js';

@Module({
  imports: [
    AppConfigModule,
    AuthCryptoModule,
    TenancyModule,
    LoggerModule.forRootAsync({
      imports: [AppConfigModule],
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => buildPinoHttpOptions(config.settings),
    }),
    // Redis storage comes when we run more than one instance.
    ThrottlerModule.forRootAsync({
      imports: [AppConfigModule],
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => ({
        throttlers: [
          {
            name: 'default',
            ttl: config.settings.RATE_LIMIT_TTL_SECONDS * 1000,
            limit: config.settings.RATE_LIMIT_MAX,
            skipIf: (context) => isPlatformThrottleRoute(context),
          },
          {
            name: 'staffLogin',
            ttl: () => config.settings.STAFF_AUTH_RATE_LIMIT_TTL_SECONDS * 1000,
            limit: () => config.settings.STAFF_AUTH_RATE_LIMIT_MAX,
            getTracker: (request) => staffLoginTracker(request),
            skipIf: (context) => !appliesStaffThrottle(context, 'login'),
          },
          {
            name: 'staffRefresh',
            ttl: () => config.settings.STAFF_AUTH_RATE_LIMIT_TTL_SECONDS * 1000,
            limit: () => config.settings.STAFF_AUTH_RATE_LIMIT_MAX,
            getTracker: (request) => staffRefreshTracker(request),
            skipIf: (context) => !appliesStaffThrottle(context, 'refresh'),
          },
          {
            name: 'staffOther',
            ttl: () => config.settings.STAFF_AUTH_RATE_LIMIT_TTL_SECONDS * 1000,
            limit: () => config.settings.STAFF_AUTH_RATE_LIMIT_MAX,
            getTracker: (request) => staffRefreshTracker(request),
            skipIf: (context) => !appliesStaffThrottle(context, 'other'),
          },
          {
            name: 'platformRead',
            ttl: () => config.settings.PLATFORM_RATE_LIMIT_TTL_SECONDS * 1000,
            limit: () => config.settings.PLATFORM_READ_RATE_LIMIT_MAX,
            getTracker: (request) => platformIpTracker(request),
            skipIf: (context) => !appliesPlatformThrottle(context, 'read'),
          },
          {
            name: 'platformWrite',
            ttl: () => config.settings.PLATFORM_RATE_LIMIT_TTL_SECONDS * 1000,
            limit: () => config.settings.PLATFORM_WRITE_RATE_LIMIT_MAX,
            getTracker: (request) => platformIpTracker(request),
            skipIf: (context) => !appliesPlatformThrottle(context, 'write'),
          },
        ],
      }),
    }),
    PrismaModule,
    TenantDbModule,
    HealthModule,
    StoresModule,
    CustomerAuthModule,
    CustomerAccountModule,
    StaffAuthModule,
    PlatformAdminModule,
    CatalogModule,
    CartModule,
    OrdersModule,
  ],
  providers: [
    // Nest runs global guards in registration order: rate limiting must precede key resolution.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: RouteScopeGuard },
    { provide: APP_GUARD, useClass: CustomerAuthGuard },
    { provide: APP_GUARD, useClass: StaffAuthGuard },
    { provide: APP_GUARD, useClass: PlatformAuthGuard },
    { provide: APP_GUARD, useClass: PermissionGuard },
    ApiExceptionFilter,
    GracefulShutdownService,
  ],
})
export class AppModule {}
