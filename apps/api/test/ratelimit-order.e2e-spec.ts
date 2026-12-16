import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { PrismaService } from '../src/infra/database/prisma.service.js';
import { closeTestApp, createTestApp } from './support/create-test-app.js';
import { TestSupportModule } from './support/test-support.module.js';
import {
  cleanupTestStoreFixtures,
  createTestStoreFixture,
  type TestStoreFixture,
} from './support/store-fixtures.js';

describe('throttling runs before store-key resolution', () => {
  let app: NestExpressApplication;

  beforeEach(async () => {
    app = await createTestApp({ imports: [TestSupportModule] });
  });

  afterEach(async () => closeTestApp(app));

  it('returns 429 on the fourth request with a valid key', async () => {
    const prisma = app.get(PrismaService);
    const stores: TestStoreFixture[] = [];
    try {
      stores.push(await createTestStoreFixture(prisma));
      const store = stores[0];
      if (!store) throw new Error('Expected a test store fixture.');
      for (let attempt = 0; attempt < 3; attempt += 1) {
        await request(app.getHttpServer())
          .get('/v1/_test/storefront-limited')
          .set('X-Store-Key', store.key)
          .expect(200);
      }
      const response = await request(app.getHttpServer())
        .get('/v1/_test/storefront-limited')
        .set('X-Store-Key', store.key)
        .expect(429);

      expect(response.body.error.code).toBe('RATE_LIMITED');
    } finally {
      await cleanupTestStoreFixtures(prisma, stores);
    }
  });

  it('returns 429 on the fourth request with malformed keys before resolving them', async () => {
    const prisma = app.get(PrismaService);
    const stores: TestStoreFixture[] = [];
    try {
      stores.push(await createTestStoreFixture(prisma));
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const response = await request(app.getHttpServer())
          .get('/v1/_test/storefront-limited')
          .set('X-Store-Key', 'garbage')
          .expect(401);
        expect(response.body.error.code).toBe('INVALID_STORE_KEY');
      }
      const response = await request(app.getHttpServer())
        .get('/v1/_test/storefront-limited')
        .set('X-Store-Key', 'garbage')
        .expect(429);

      expect(response.body.error.code).toBe('RATE_LIMITED');
    } finally {
      await cleanupTestStoreFixtures(prisma, stores);
    }
  });
});
