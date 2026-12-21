// Reads validated environment variables from the repository root .env through AppConfigModule.
// CI will provide dummy values when this exporter is used in chunk 4.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import process from 'node:process';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from '../dist/app.module.js';
import { configureApp } from '../dist/app.setup.js';

function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([first], [second]) => first.localeCompare(second))
      .map(([key, item]) => [key, sortKeys(item)]),
  );
}

const app = await NestFactory.create(AppModule, { logger: false });
try {
  configureApp(app);
  const config = new DocumentBuilder()
    .setTitle('Commerce Platform API')
    .setVersion('1.0')
    .setDescription('API for the multi-store commerce platform.')
    .addTag('health', 'API process health checks')
    .addApiKey({ type: 'apiKey', in: 'header', name: 'X-Store-Key' }, 'StoreKey')
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }, 'CustomerBearer')
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }, 'StaffBearer')
    .build();
  const document = SwaggerModule.createDocument(app, config);
  const outputPath = resolve(process.cwd(), '../../packages/sdk/openapi.json');
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(sortKeys(document), null, 2)}\n`);
} finally {
  await app.close();
}
