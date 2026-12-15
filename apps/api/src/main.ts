import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { AppConfigService } from './config/config.service.js';
import { GracefulShutdownService } from './common/graceful-shutdown.service.js';
import { configureApp } from './app.setup.js';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
    bufferLogs: true,
    return503OnClosing: true,
  });
  configureApp(app);

  app.get(GracefulShutdownService).watchSignals();
  app.enableShutdownHooks(['SIGTERM', 'SIGINT']);

  const port = app.get(AppConfigService).settings.API_PORT;
  await app.listen(port);
  new Logger('Bootstrap').log(`API listening on port ${port}`);
}

await bootstrap();
