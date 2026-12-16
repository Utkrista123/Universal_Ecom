import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { PrismaService } from '../../src/infra/database/prisma.service.js';
import { closeTestApp, createTestApp } from '../support/create-test-app.js';
import { TestSupportModule } from '../support/test-support.module.js';
import {
  cleanupTestStoreFixtures,
  createTestStoreFixture,
  type TestStoreFixture,
} from '../support/store-fixtures.js';

describe('tenant context under concurrent requests', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    app = await createTestApp({ imports: [TestSupportModule] });
    prisma = app.get(PrismaService);
  });

  afterAll(async () => closeTestApp(app));

  it('keeps each parallel response associated with its own store', async () => {
    const stores: TestStoreFixture[] = [];
    try {
      stores.push(await createTestStoreFixture(prisma));
      stores.push(await createTestStoreFixture(prisma));
      const [storeA, storeB] = stores;
      if (!storeA || !storeB) throw new Error('Expected two test store fixtures.');
      const responses = await Promise.all(
        Array.from({ length: 60 }, (_, index) => {
          const store = index % 2 === 0 ? storeA : storeB;
          return request(app.getHttpServer())
            .get('/v1/_test/whoami')
            .set('X-Store-Key', store.key)
            .expect(200);
        }),
      );

      expect(responses.map((response) => response.body.slug)).toEqual(
        Array.from({ length: 60 }, (_, index) => (index % 2 === 0 ? storeA.slug : storeB.slug)),
      );
    } finally {
      await cleanupTestStoreFixtures(prisma, stores);
    }
  });
});
