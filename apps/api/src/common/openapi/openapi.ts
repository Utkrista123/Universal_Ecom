import { Logger } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { ThrottlerStorage, normalizeIp } from '@nestjs/throttler';
import helmet from 'helmet';
import type { NextFunction, Request, Response } from 'express';
import type { Environment } from '../../config/env.schema.js';
import { requestIdFromHeader } from '../request-id.js';
import { formatErrorForLog } from '../logging/error-log-scrubber.js';

export function areDocsEnabled(nodeEnv: Environment['NODE_ENV'], docsEnabled: boolean): boolean {
  return nodeEnv !== 'production' || docsEnabled;
}

export function setupOpenApi(app: NestExpressApplication, settings: Environment): void {
  if (!areDocsEnabled(settings.NODE_ENV, settings.DOCS_ENABLED)) return;

  const config = new DocumentBuilder()
    .setTitle('Commerce Platform API')
    .setVersion('1.0')
    .setDescription('API for the multi-store commerce platform.')
    .addTag('health', 'API process health checks')
    .addTag('stores', 'Storefront store profile')
    .addTag('staff-auth', 'Staff authentication and active-store selection')
    .addTag('staff', 'Staff operations for the active store')
    .addApiKey({ type: 'apiKey', in: 'header', name: 'X-Store-Key' }, 'StoreKey')
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }, 'CustomerBearer')
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }, 'StaffBearer')
    .build();
  const document = SwaggerModule.createDocument(app, config);

  // Swagger UI needs inline scripts and styles; keep these relaxed directives scoped to its routes.
  app.use(
    '/v1/docs',
    helmet({
      contentSecurityPolicy: {
        directives: {
          scriptSrc: ["'self'", "'unsafe-inline'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:'],
        },
      },
    }),
  );

  const storage = app.get<ThrottlerStorage>(ThrottlerStorage);
  const rateLimitMiddleware = (request: Request, response: Response, next: NextFunction): void => {
    const tracker = normalizeIp(request.ip ?? request.socket.remoteAddress ?? 'unknown');
    void storage
      .increment(
        `swagger-${tracker}`,
        settings.RATE_LIMIT_TTL_SECONDS * 1000,
        settings.RATE_LIMIT_MAX,
        settings.RATE_LIMIT_TTL_SECONDS * 1000,
        'default',
      )
      .then((record) => {
        if (!record.isBlocked) {
          next();
          return;
        }

        const requestId = requestIdFromHeader(request.headers['x-request-id']);
        response
          .setHeader('Retry-After', Math.ceil(record.timeToBlockExpire / 1000))
          .status(429)
          .json({
            error: {
              code: 'RATE_LIMITED',
              message: 'Too many requests. Please try again later.',
              requestId,
            },
          });
      })
      .catch((error: unknown) => {
        new Logger('OpenApiRateLimit').error(
          formatErrorForLog(error),
          `requestId=${requestIdFromHeader(request.headers['x-request-id'])}`,
        );
        next(error);
      });
  };
  app.use(['/v1/docs', '/v1/docs-json'], rateLimitMiddleware);

  SwaggerModule.setup('docs', app, document, {
    useGlobalPrefix: true,
    jsonDocumentUrl: 'docs-json',
    raw: ['json'],
  });
}
