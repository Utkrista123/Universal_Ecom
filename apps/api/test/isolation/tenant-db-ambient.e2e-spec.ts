import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { TenantDbService } from '../../src/infra/database/tenant-db.service.js';
import { PrismaService } from '../../src/infra/database/prisma.service.js';
import { closeTestApp, createTestApp } from '../support/create-test-app.js';
import { TestSupportModule } from '../support/test-support.module.js';
import {
  cleanupTestStoreFixtures,
  createTestStoreFixture,
  type TestStoreFixture,
} from '../support/store-fixtures.js';

describe('ambient tenant database client', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let tenantDb: TenantDbService;

  beforeAll(async () => {
    app = await createTestApp({ imports: [TestSupportModule] });
    prisma = app.get(PrismaService);
    tenantDb = app.get(TenantDbService);
  });

  afterAll(async () => closeTestApp(app));

  it('scopes settings and domain reads to the storefront key across concurrent requests', async () => {
    const stores: TestStoreFixture[] = [];
    try {
      stores.push(await createTestStoreFixture(prisma));
      stores.push(await createTestStoreFixture(prisma));
      const [storeA, storeB] = stores;
      if (!storeA || !storeB) throw new Error('Expected two test stores.');

      const settingsA = await request(app.getHttpServer())
        .get('/v1/_test/my-settings')
        .set('X-Store-Key', storeA.key)
        .expect(200);
      const settingsB = await request(app.getHttpServer())
        .get('/v1/_test/my-settings')
        .set('X-Store-Key', storeB.key)
        .expect(200);
      expect(settingsA.body).toEqual({ contactEmail: `hello@${storeA.slug}.example` });
      expect(settingsB.body).toEqual({ contactEmail: `hello@${storeB.slug}.example` });

      const domainsA = await request(app.getHttpServer())
        .get('/v1/_test/all-domains')
        .set('X-Store-Key', storeA.key)
        .expect(200);
      const domainsB = await request(app.getHttpServer())
        .get('/v1/_test/all-domains')
        .set('X-Store-Key', storeB.key)
        .expect(200);
      expect(domainsA.body).toEqual([{ host: storeA.host }]);
      expect(domainsB.body).toEqual([{ host: storeB.host }]);

      const requests = await Promise.all(
        Array.from({ length: 60 }, (_unused, index) => {
          const store = index % 2 === 0 ? storeA : storeB;
          return request(app.getHttpServer())
            .get('/v1/_test/my-settings')
            .set('X-Store-Key', store.key);
        }),
      );
      for (const [index, response] of requests.entries()) {
        const expectedStore = index % 2 === 0 ? storeA : storeB;
        expect(response.status).toBe(200);
        expect(response.body).toEqual({ contactEmail: `hello@${expectedStore.slug}.example` });
      }
    } finally {
      await cleanupTestStoreFixtures(prisma, stores);
    }
  });

  it('returns a safe internal error when tenant code reaches a global model or raw method', async () => {
    const stores: TestStoreFixture[] = [];
    try {
      stores.push(await createTestStoreFixture(prisma));
      const store = stores[0];
      if (!store) throw new Error('Expected a test store.');

      for (const route of ['global-access', 'raw-access']) {
        const response = await request(app.getHttpServer())
          .get(`/v1/_test/${route}`)
          .set('X-Store-Key', store.key)
          .expect(500);
        expect(response.body.error).toMatchObject({
          code: 'INTERNAL_ERROR',
          message: 'Something went wrong.',
        });
        expect(response.text).not.toMatch(/Global model Store|Raw database operations/);
      }
    } finally {
      await cleanupTestStoreFixtures(prisma, stores);
    }
  });

  it('rejects ambient database access outside a tenant request context', async () => {
    await expect(tenantDb.db.storeSettings.findMany()).rejects.toThrow(
      'Tenant context is missing.',
    );
  });
});
