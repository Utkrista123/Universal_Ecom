import { BadRequestException, StandardSchemaValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { Logger as PinoApplicationLogger } from 'nestjs-pino';
import { ApiExceptionFilter } from './common/filters/api-exception.filter.js';
import { TenantContextMiddleware } from './common/tenancy/tenant-context.middleware.js';
import { setupOpenApi } from './common/openapi/openapi.js';
import { requestIdFromHeader } from './common/request-id.js';
import { validationDetails } from './common/validation/validation-details.js';
import { AppConfigService } from './config/config.service.js';

export function configureApp(app: NestExpressApplication): void {
  const tenantContextMiddleware = app.get(TenantContextMiddleware);
  app.use(tenantContextMiddleware.use.bind(tenantContextMiddleware));
  app.useLogger(app.get(PinoApplicationLogger));

  const settings = app.get(AppConfigService).settings;
  app.setGlobalPrefix('v1');
  app.use((request: Request, response: Response, next: NextFunction) => {
    response.setHeader('X-Request-Id', requestIdFromHeader(request.headers['x-request-id']));
    if (/^\/v1\/checkout\/orders\/?$/i.test(request.path)) {
      response.vary('X-Store-Key, X-Cart-Token, Authorization, Idempotency-Key');
      response.setHeader('Cache-Control', 'no-store');
    }
    if (/^\/v1\/(?:customer|staff|checkout)\/orders(?:\/|$)/i.test(request.path)) {
      response.vary('X-Store-Key, X-Order-Token, Authorization');
      response.setHeader('Cache-Control', 'no-store');
    }
    if (/^\/v1\/cart(?:\/|$)/i.test(request.path)) {
      response.vary('X-Store-Key, X-Cart-Token, Authorization');
      response.setHeader('Cache-Control', 'no-store');
    }
    if (request.path === '/v1/storefront' || request.path.startsWith('/v1/storefront/')) {
      response.vary('X-Store-Key');
      response.setHeader('Cache-Control', 'no-store');
    }
    next();
  });
  app.useBodyParser('json', { limit: '1mb' });
  app.disable('x-powered-by');
  app.use(helmet());

  const allowedOrigins = new Set(
    [
      ...(settings.STOREFRONT_URL ? [settings.STOREFRONT_URL] : []),
      ...(settings.STOREFRONT_URLS ?? '')
        .split(',')
        .map((url) => url.trim())
        .filter((url) => url.length > 0)
        .map((url) => url),
      new URL(settings.ADMIN_URL).origin,
    ].map((url) => new URL(url).origin),
  );
  // TODO: Resolve per-store domains from the database in Phase 4.
  app.enableCors({
    origin: (origin, callback) =>
      callback(null, origin === undefined || allowedOrigins.has(origin)),
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Request-Id',
      'Idempotency-Key',
      'X-Store-Key',
      'X-Cart-Token',
      'X-Order-Token',
    ],
    exposedHeaders: ['X-Request-Id', 'Idempotent-Replayed'],
  });

  if (settings.TRUST_PROXY) {
    app.set('trust proxy', true);
  }

  app.useGlobalFilters(app.get(ApiExceptionFilter));
  app.useGlobalPipes(
    new StandardSchemaValidationPipe({
      exceptionFactory: (issues) =>
        new BadRequestException(
          { message: 'Request validation failed.', details: validationDetails(issues) },
          { errorCode: 'VALIDATION_ERROR' },
        ),
    }),
  );

  setupOpenApi(app, settings);
}
