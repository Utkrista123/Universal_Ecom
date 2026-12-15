import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { PrismaService } from '../src/infra/database/prisma.service.js';
import { closeTestApp, createTestApp } from './support/create-test-app.js';

describe('test database persistence', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => closeTestApp(app));

  it('writes, reads, and removes only its own AppMeta row', async () => {
    const prisma = app.get(PrismaService);
    const key = `e2e-check-${randomUUID()}`;

    try {
      await prisma.appMeta.create({ data: { key, value: 'created by this e2e test' } });
      await expect(prisma.appMeta.findUnique({ where: { key } })).resolves.toMatchObject({
        key,
        value: 'created by this e2e test',
      });
    } finally {
      await prisma.appMeta.deleteMany({ where: { key } });
    }

    await expect(prisma.appMeta.findUnique({ where: { key } })).resolves.toBeNull();
  });
});
