import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { AuthCryptoModule } from './common/auth/auth-crypto.module.js';
import { AppConfigModule } from './config/config.module.js';
import { AppConfigService } from './config/config.service.js';
import { ApiExceptionFilter } from './common/filters/api-exception.filter.js';
import { requestLogRedaction } from './common/logging/request-redaction.js';
import { GracefulShutdownService } from './common/graceful-shutdown.service.js';
import { PrismaModule } from './infra/database/prisma.module.js';
import { TenantDbModule } from './infra/database/tenant-db.module.js';
import { isValidRequestId, requestIdFromHeader } from './common/request-id.js';
import { TenancyModule } from './common/tenancy/tenancy.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { StoresModule } from './modules/stores/stores.module.js';
import { RouteScopeGuard } from './modules/stores/route-scope.guard.js';

@Module({
  imports: [
    AppConfigModule,
    AuthCryptoModule,
    TenancyModule,
    LoggerModule.forRootAsync({
      imports: [AppConfigModule],
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => ({
        pinoHttp: {
          level: config.settings.LOG_LEVEL,
          transport:
            config.settings.NODE_ENV === 'development'
              ? { target: 'pino-pretty', options: { colorize: true } }
              : undefined,
          redact: requestLogRedaction,
          genReqId: (request, response) => {
            const responseRequestId = response.getHeader('X-Request-Id');
            const requestId = isValidRequestId(responseRequestId)
              ? responseRequestId
              : requestIdFromHeader(request.headers['x-request-id']);
            response.setHeader('X-Request-Id', requestId);
            return requestId;
          },
          autoLogging: {
            ignore: (request) =>
              ['/v1/health/live', '/v1/health/ready'].includes(request.url?.split('?')[0] ?? ''),
          },
        },
      }),
    }),
    // Redis storage comes when we run more than one instance.
    ThrottlerModule.forRootAsync({
      imports: [AppConfigModule],
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => ({
        throttlers: [
          {
            ttl: config.settings.RATE_LIMIT_TTL_SECONDS * 1000,
            limit: config.settings.RATE_LIMIT_MAX,
          },
        ],
      }),
    }),
    PrismaModule,
    TenantDbModule,
    HealthModule,
    StoresModule,
  ],
  providers: [
    // Nest runs global guards in registration order: rate limiting must precede key resolution.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: RouteScopeGuard },
    ApiExceptionFilter,
    GracefulShutdownService,
  ],
})
export class AppModule {}
