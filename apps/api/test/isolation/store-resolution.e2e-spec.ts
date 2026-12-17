import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { generateStoreKey } from '../../src/modules/stores/store-key.js';
import { StoreResolverService } from '../../src/modules/stores/store-resolver.service.js';
import { PrismaService } from '../../src/infra/database/prisma.service.js';
import { closeTestApp, createTestApp } from '../support/create-test-app.js';
import { TestSupportModule } from '../support/test-support.module.js';
import {
  cleanupTestStoreFixtures,
  createTestStoreFixture,
  type TestStoreFixture,
} from '../support/store-fixtures.js';

describe('store key resolution', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    app = await createTestApp({ imports: [TestSupportModule] });
    prisma = app.get(PrismaService);
  });

  afterAll(async () => closeTestApp(app));

  async function withStores<T>(
    count: number,
    work: (stores: TestStoreFixture[]) => Promise<T>,
  ): Promise<T> {
    const stores: TestStoreFixture[] = [];
    try {
      for (let index = 0; index < count; index += 1) {
        stores.push(await createTestStoreFixture(prisma));
      }
      return await work(stores);
    } finally {
      await cleanupTestStoreFixtures(prisma, stores);
    }
  }

  it('requires a store key and gives malformed, unknown, and revoked keys the same error', async () => {
    await withStores(1, async (stores) => {
      const store = stores[0];
      if (!store) throw new Error('Expected a test store fixture.');
      const unknownKey = generateStoreKey().key;
      const revokedKey = generateStoreKey();
      await prisma.storeApiKey.create({
        data: {
          storeId: store.id,
          name: 'Revoked e2e key',
          keyPrefix: revokedKey.prefix,
          keyHash: revokedKey.hash,
          revokedAt: new Date(),
        },
      });

      const missing = await request(app.getHttpServer()).get('/v1/store').expect(401);
      const malformed = await request(app.getHttpServer())
        .get('/v1/store')
        .set('X-Store-Key', 'bad')
        .expect(401);
      const unknown = await request(app.getHttpServer())
        .get('/v1/store')
        .set('X-Store-Key', unknownKey)
        .expect(401);
      const revoked = await request(app.getHttpServer())
        .get('/v1/store')
        .set('X-Store-Key', revokedKey.key)
        .expect(401);

      expect(missing.body.error.code).toBe('STORE_KEY_REQUIRED');
      const errors = [malformed, unknown, revoked].map((response) => ({
        ...response.body.error,
        requestId: undefined,
      }));
      expect(errors[0]).toEqual({
        code: 'INVALID_STORE_KEY',
        message: 'The store key is not valid.',
        requestId: undefined,
      });
      expect(errors[1]).toEqual(errors[0]);
      expect(errors[2]).toEqual(errors[0]);
    });
  });

  it('returns profiles selected only by key, with key-dependent cache headers', async () => {
    await withStores(2, async (stores) => {
      const storeA = stores[0];
      const storeB = stores[1];
      if (!storeA || !storeB) throw new Error('Expected two test store fixtures.');
      const responseA = await request(app.getHttpServer())
        .get('/v1/store')
        .set('X-Store-Key', storeA.key)
        .expect(200);
      const responseB = await request(app.getHttpServer())
        .get('/v1/store')
        .set('X-Store-Key', storeB.key)
        .expect(200);

      expect(responseA.body).toMatchObject({
        slug: storeA.slug,
        name: `E2E ${storeA.slug}`,
        currency: 'NPR',
        timezone: 'Asia/Kathmandu',
        defaultLocale: 'en',
        settings: {
          contactEmail: `hello@${storeA.slug}.example`,
          supportedLocales: ['en'],
        },
      });
      expect(responseA.body).not.toHaveProperty('id');
      expect(responseA.body).not.toHaveProperty('status');
      expect(responseB.body.slug).toBe(storeB.slug);
      expect(responseA.headers['cache-control']).toBe('no-store');
      expect(responseA.headers.vary).toContain('X-Store-Key');

      const hostHeader = await request(app.getHttpServer())
        .get('/v1/store')
        .set('Host', storeB.host)
        .set('X-Store-Key', storeA.key)
        .expect(200);
      expect(hostHeader.body.slug).toBe(storeA.slug);

      const requestInput = await request(app.getHttpServer())
        .get('/v1/store')
        .set('X-Store-Key', storeA.key)
        .set('X-Store-Id', storeB.id)
        .query({ store_id: storeB.id, storeId: storeB.id })
        .expect(200);
      expect(requestInput.body.slug).toBe(storeA.slug);
    });
  });

  it('returns STORE_SUSPENDED for a suspended store', async () => {
    await withStores(1, async (stores) => {
      const store = stores[0];
      if (!store) throw new Error('Expected a test store fixture.');
      await prisma.store.update({ where: { id: store.id }, data: { status: 'SUSPENDED' } });

      const response = await request(app.getHttpServer())
        .get('/v1/store')
        .set('X-Store-Key', store.key)
        .expect(403);

      expect(response.body.error).toMatchObject({
        code: 'STORE_SUSPENDED',
        message: 'This store is currently unavailable.',
      });
    });
  });

  it('allows a CORS preflight without a store key', async () => {
    const origin = new URL(process.env.STOREFRONT_URL ?? 'http://localhost:3000').origin;
    await request(app.getHttpServer())
      .options('/v1/store')
      .set('Origin', origin)
      .set('Access-Control-Request-Method', 'GET')
      .set('Access-Control-Request-Headers', 'x-store-key')
      .expect(204);
  });

  it('rejects duplicated store-key header values', async () => {
    await withStores(2, async (stores) => {
      const storeA = stores[0];
      const storeB = stores[1];
      if (!storeA || !storeB) throw new Error('Expected two test store fixtures.');
      const response = await request(app.getHttpServer())
        .get('/v1/store')
        .set('X-Store-Key', `${storeA.key}, ${storeB.key}`)
        .expect(401);

      expect(response.body.error.code).toBe('INVALID_STORE_KEY');
    });
  });

  it('keeps cached keys usable until invalidated, then rejects the revoked key', async () => {
    await withStores(1, async (stores) => {
      const store = stores[0];
      if (!store) throw new Error('Expected a test store fixture.');
      await request(app.getHttpServer()).get('/v1/store').set('X-Store-Key', store.key).expect(200);
      await prisma.storeApiKey.updateMany({
        where: { storeId: store.id },
        data: { revokedAt: new Date() },
      });

      await request(app.getHttpServer()).get('/v1/store').set('X-Store-Key', store.key).expect(200);
      app.get(StoreResolverService).invalidateStore(store.id);
      const response = await request(app.getHttpServer())
        .get('/v1/store')
        .set('X-Store-Key', store.key)
        .expect(401);

      expect(response.body.error.code).toBe('INVALID_STORE_KEY');
    });
  });
});
