import { BadRequestException, Logger, StandardSchemaValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import type { NextFunction, Request, Response } from 'express';
import { Logger as PinoApplicationLogger } from 'nestjs-pino';
import { AppModule } from './app.module.js';
import { AppConfigService } from './config/config.service.js';
import { validationDetails } from './common/validation/validation-details.js';
import { GracefulShutdownService } from './common/graceful-shutdown.service.js';
import { requestIdFromHeader } from './common/request-id.js';
import { setupOpenApi } from './common/openapi/openapi.js';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
    bufferLogs: true,
    return503OnClosing: true,
  });
  app.useLogger(app.get(PinoApplicationLogger));

  const config = app.get(AppConfigService);
  const settings = config.settings;

  app.setGlobalPrefix('v1');
  app.use((request: Request, response: Response, next: NextFunction) => {
    response.setHeader('X-Request-Id', requestIdFromHeader(request.headers['x-request-id']));
    next();
  });
  app.useBodyParser('json', { limit: '1mb' });
  app.disable('x-powered-by');
  app.use(helmet());

  const allowedOrigins = new Set([
    new URL(settings.STOREFRONT_URL).origin,
    new URL(settings.ADMIN_URL).origin,
  ]);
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
    ],
    exposedHeaders: ['X-Request-Id'],
  });

  if (settings.TRUST_PROXY) {
    app.set('trust proxy', true);
  }

  app.useGlobalPipes(
    new StandardSchemaValidationPipe({
      exceptionFactory: (issues) =>
        new BadRequestException(
          { message: 'Request validation failed.', details: validationDetails(issues) },
          { errorCode: 'VALIDATION_ERROR' },
        ),
    }),
  );

  app.get(GracefulShutdownService).watchSignals();
  app.enableShutdownHooks(['SIGTERM', 'SIGINT']);
  setupOpenApi(app, settings);

  const port = settings.API_PORT;
  await app.listen(port);
  new Logger('Bootstrap').log(`API listening on port ${port}`);
}

await bootstrap();
