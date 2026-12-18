import type { InjectionToken, ModuleMetadata } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import type { DestinationStream } from 'pino';
import { PARAMS_PROVIDER_TOKEN } from 'nestjs-pino';
import { AppConfigService } from '../../src/config/config.service.js';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { buildPinoHttpOptions } from '../../src/common/logging/pino-http-options.js';

interface ProviderOverride {
  token: InjectionToken;
  value: unknown;
}

export interface CreateTestAppOptions {
  imports?: NonNullable<ModuleMetadata['imports']>;
  overrides?: ProviderOverride[];
  loggerDestination?: DestinationStream;
}

export async function createTestApp(
  options: CreateTestAppOptions = {},
): Promise<NestExpressApplication> {
  const builder = Test.createTestingModule({
    imports: [AppModule, ...(options.imports ?? [])],
  });

  for (const override of options.overrides ?? []) {
    builder.overrideProvider(override.token).useValue(override.value);
  }
  if (options.loggerDestination) {
    builder.overrideProvider(PARAMS_PROVIDER_TOKEN).useFactory({
      factory: (config: AppConfigService) => {
        const loggerOptions = buildPinoHttpOptions(config.settings, { includeTransport: false });
        return {
          ...loggerOptions,
          pinoHttp: [loggerOptions.pinoHttp, options.loggerDestination!],
        };
      },
      inject: [AppConfigService],
    });
  }

  const testingModule = await builder.compile();
  const app = testingModule.createNestApplication<NestExpressApplication>({
    bodyParser: false,
    bufferLogs: true,
    return503OnClosing: true,
  });

  configureApp(app);
  await app.init();
  return app;
}

export async function closeTestApp(app: NestExpressApplication | undefined): Promise<void> {
  if (app) await app.close();
}
