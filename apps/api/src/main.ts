import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { AppConfigService } from './config/config.service.js';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  const config = app.get(AppConfigService);
  const port = config.settings.API_PORT;
  await app.listen(port);
  console.log(`API listening on port ${port}`);
}

await bootstrap();
