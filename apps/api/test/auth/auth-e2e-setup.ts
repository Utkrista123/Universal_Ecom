import type { NestExpressApplication } from '@nestjs/platform-express';
import type { PrismaService } from '../../src/infra/database/prisma.service.js';
import type { CreateTestAppOptions } from '../support/create-test-app.js';

export interface AuthTestApplication {
  app: NestExpressApplication;
  prisma: PrismaService;
  close(): Promise<void>;
}

export async function startAuthTestApplication(
  options: CreateTestAppOptions = {},
): Promise<AuthTestApplication> {
  const { createTestApp, closeTestApp } = await import('../support/create-test-app.js');
  const { PrismaService: PrismaServiceToken } =
    await import('../../src/infra/database/prisma.service.js');
  const app = await createTestApp(options);
  return {
    app,
    prisma: app.get(PrismaServiceToken),
    close: () => closeTestApp(app),
  };
}
