import { randomBytes } from 'node:crypto';
import request from 'supertest';
import type { Test } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { PrismaService } from '../../src/infra/database/prisma.service.js';
import { cleanupStoresById } from '../support/store-fixtures.js';
import { TestSupportModule } from '../support/test-support.module.js';
import {
  cartRouteIsolationCases,
  routeIsolationCases,
  type RouteIsolationCase,
} from './route-isolation-cases.js';

interface AttackCase {
  name: string;
  apply(test: Test, storeA: RouteFixture['storeA'], storeB: RouteFixture['storeB']): Test;
  expectedCode?: string;
  trailingWhitespace?: boolean;
}

function percentEncodeEveryCharacter(value: string): string {
  return [...value]
    .map((character) => `%${character.codePointAt(0)?.toString(16).padStart(2, '0')}`)
    .join('');
}

type RouteFixture = Awaited<ReturnType<RouteIsolationCase['setup']>>;

const attacks: AttackCase[] = [
  { name: 'Host', apply: (test, _a, b) => test.set('Host', b.host) },
  { name: 'X-Forwarded-Host', apply: (test, _a, b) => test.set('X-Forwarded-Host', b.host) },
  { name: 'Forwarded host', apply: (test, _a, b) => test.set('Forwarded', `host=${b.host}`) },
  { name: 'X-Store-Id', apply: (test, _a, b) => test.set('X-Store-Id', b.id) },
  { name: 'X-Store-Slug', apply: (test, _a, b) => test.set('X-Store-Slug', b.slug) },
  { name: 'X-Tenant-Id', apply: (test, _a, b) => test.set('X-Tenant-Id', b.id) },
  { name: 'X-Tenant', apply: (test, _a, b) => test.set('X-Tenant', b.slug) },
  { name: 'storeId query', apply: (test, _a, b) => test.query({ storeId: b.id }) },
  { name: 'store_id query', apply: (test, _a, b) => test.query({ store_id: b.id }) },
  { name: 'store query', apply: (test, _a, b) => test.query({ store: b.slug }) },
  { name: 'tenant query', apply: (test, _a, b) => test.query({ tenant: b.id }) },
  { name: 'slug query', apply: (test, _a, b) => test.query({ slug: b.slug }) },
  { name: 'store cookie', apply: (test, _a, b) => test.set('Cookie', `store=${b.slug}`) },
  { name: 'store_id cookie', apply: (test, _a, b) => test.set('Cookie', `store_id=${b.id}`) },
  { name: 'store key cookie', apply: (test, _a, b) => test.set('Cookie', `X-Store-Key=${b.key}`) },
  { name: 'key query', apply: (test, _a, b) => test.query({ key: b.key }) },
  { name: 'x-store-key query', apply: (test, _a, b) => test.query({ 'x-store-key': b.key }) },
  {
    name: 'authorization bearer',
    apply: (test, _a, b) => test.set('Authorization', `Bearer ${b.key}`),
  },
  {
    name: 'duplicate key A then B',
    apply: (test, a, b) => {
      const setHeader = test.set as unknown as (field: string, value: string | string[]) => Test;
      return setHeader.call(test, 'X-Store-Key', [a.key, b.key]);
    },
    expectedCode: 'INVALID_STORE_KEY',
  },
  {
    name: 'duplicate key B then A',
    apply: (test, a, b) => {
      const setHeader = test.set as unknown as (field: string, value: string | string[]) => Test;
      return setHeader.call(test, 'X-Store-Key', [b.key, a.key]);
    },
    expectedCode: 'INVALID_STORE_KEY',
  },
  {
    name: 'trailing key whitespace',
    apply: (test, a) => test.set('X-Store-Key', `${a.key} `),
    trailingWhitespace: true,
  },
  {
    name: 'internal key whitespace',
    apply: (test, a) => test.set('X-Store-Key', `${a.key.slice(0, 5)} ${a.key.slice(5)}`),
    expectedCode: 'INVALID_STORE_KEY',
  },
  {
    name: 'wrong key case',
    apply: (test, a) => test.set('X-Store-Key', a.key.toUpperCase()),
    expectedCode: 'INVALID_STORE_KEY',
  },
  {
    name: 'percent-encoded key',
    apply: (test, a) => test.set('X-Store-Key', percentEncodeEveryCharacter(a.key)),
    expectedCode: 'INVALID_STORE_KEY',
  },
  { name: 'plain key baseline', apply: (test) => test },
  {
    name: 'B key in query without header',
    apply: (test, _a, b) => test.unset('X-Store-Key').query({ key: b.key }),
    expectedCode: 'STORE_KEY_REQUIRED',
  },
];

const routeCases = Object.entries(routeIsolationCases);

describe('storefront request confusion attacks', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const oldEnvironment = new Map<string, string | undefined>();
  beforeAll(async () => {
    for (const [key, value] of Object.entries({
      LOGIN_MAX_FAILED_ATTEMPTS: '1000',
      AUTH_RATE_LIMIT_MAX: '100000',
      RATE_LIMIT_MAX: '100000',
    })) {
      oldEnvironment.set(key, process.env[key]);
      process.env[key] = value;
    }
    const { createTestApp } = await import('../support/create-test-app.js');
    app = await createTestApp({ imports: [TestSupportModule] });
    prisma = app.get(PrismaService);
  });
  afterAll(async () => {
    const { closeTestApp } = await import('../support/create-test-app.js');
    await closeTestApp(app);
    for (const [key, value] of oldEnvironment) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('hides checkout carts from another store and another customer', async () => {
    const { buildMatrixFixtures } = await import('./matrix-fixtures.js');
    const fixture = await buildMatrixFixtures(app);
    try {
      const client = request(app.getHttpServer());
      const key = fixture.keys.own!;
      const owner = await fixture.freshCustomerToken('A');
      const other = await fixture.freshCustomerPrincipal('A');
      const created = await client
        .post('/v1/cart')
        .set('X-Store-Key', key)
        .set('Authorization', 'Bearer ' + owner)
        .expect(201);
      const checkout = (storeKey: string) =>
        client
          .post('/v1/checkout/orders')
          .set('X-Store-Key', storeKey)
          .set('X-Cart-Token', created.body.cartToken)
          .set('Idempotency-Key', 'isolation-order-01')
          .send({
            contact: { name: 'Test', email: 'test@example.test', phone: '1234567' },
            shippingAddress: { line1: 'Test', city: 'Kathmandu', countryCode: 'NP' },
            paymentMethod: 'CASH_ON_DELIVERY',
          });
      const cross = await checkout(fixture.keys.other!).expect(404);
      const wrong = await checkout(key)
        .set('Authorization', 'Bearer ' + other.token)
        .expect(404);
      for (const response of [cross, wrong])
        expect(response.body.error.code).toBe('CART_NOT_FOUND');
      const owned = await checkout(key)
        .set('Authorization', 'Bearer ' + owner)
        .expect(409);
      expect(owned.body.error.code).toBe('CART_EMPTY');
      const storeId = fixture.ids.stores[0]!;
      const catalog = await fixture.createCatalogFixture('A', 'POST /v1/checkout/orders');
      await prisma.storeSettings.update({
        where: { storeId },
        data: { cashOnDeliveryEnabled: true },
      });
      await prisma.product.update({ where: { id: catalog.productId }, data: { status: 'ACTIVE' } });
      await client
        .post('/v1/cart/items')
        .set('X-Store-Key', key)
        .set('X-Cart-Token', created.body.cartToken)
        .set('Authorization', 'Bearer ' + owner)
        .send({ variantId: catalog.variantId, quantity: 1 })
        .expect(200);
      const placed = await checkout(key)
        .set('Authorization', 'Bearer ' + owner)
        .expect(201);
      expect(
        await prisma.order.count({
          where: { id: placed.body.id, storeId, customerId: fixture.ids.customers[0] },
        }),
      ).toBe(1);
      expect(await prisma.order.count({ where: { storeId: fixture.ids.stores[1]! } })).toBe(0);
    } finally {
      await fixture.cleanup();
    }
  });

  it('isolates guest tokens, item IDs and cart mutations across stores and carts', async () => {
    const { storeA, storeB } = await routeIsolationCases['GET /v1/store'].setup(prisma);
    try {
      const client = request(app.getHttpServer());
      const create = () =>
        client
          .post('/v1/cart')
          .set('X-Store-Key', storeA.key)
          .expect(cartRouteIsolationCases['POST /v1/cart'].baselineStatus);
      const first = await create();
      const second = await create();
      const token = first.body.cartToken;
      const variant = await prisma.variant.findFirstOrThrow({ where: { storeId: storeA.id } });
      const body = { variantId: variant.id, quantity: 1 };
      const headers = { 'X-Store-Key': storeA.key, 'X-Cart-Token': token };
      const foreign = { ...headers, 'X-Store-Key': storeB.key };
      const another = { ...headers, 'X-Cart-Token': second.body.cartToken };
      const otherVariant = await prisma.variant.findFirstOrThrow({ where: { storeId: storeB.id } });
      await client
        .post('/v1/cart/items')
        .set(headers)
        .send({ ...body, variantId: otherVariant.id })
        .expect(409);
      await client
        .post('/v1/cart/items')
        .set(headers)
        .send({ ...body, priceAmount: 1 })
        .expect(400);
      const added = await client.post('/v1/cart/items').set(headers).send(body).expect(200);
      const path = '/v1/cart/items/' + added.body.items[0].id;
      const missing = await client.get('/v1/cart').set(foreign).expect(404);
      expect(missing.body.error.code).toBe('CART_NOT_FOUND');
      await client.post('/v1/cart/items').set(foreign).send(body).expect(404);
      for (const credentials of [foreign, another]) {
        await client.patch(path).set(credentials).send({ quantity: 1 }).expect(404);
        await client.delete(path).set(credentials).expect(404);
      }
      const read = await client.get('/v1/cart').set(headers).expect(200);
      expect(read.body.items).toHaveLength(1);
      expect(read.body).not.toHaveProperty('cartToken');
      expect(read.headers['cache-control']).toBe('no-store');
      for (const name of ['X-Store-Key', 'X-Cart-Token', 'Authorization'])
        expect(read.headers.vary).toContain(name);
      await client.patch(path).set(headers).send({ quantity: 1 }).expect(200);
      await client.delete(path).set(headers).expect(200);
      await prisma.cart.update({ where: { id: first.body.id }, data: { expiresAt: new Date(0) } });
      await prisma.cart.update({
        where: { id: second.body.id },
        data: { status: 'CONVERTED', convertedAt: new Date() },
      });
      for (const credentials of [headers, another, { 'X-Store-Key': storeA.key }]) {
        const denied = await client.get('/v1/cart').set(credentials).expect(404);
        expect(denied.body.error.code).toBe(missing.body.error.code);
      }
    } finally {
      await cleanupStoresById(prisma, [storeA.id, storeB.id]);
    }
  });

  it.each(routeCases.flatMap(([key]) => attacks.map((attack) => [key, attack] as const)))(
    '%s ignores %s targeting another store',
    async (key, attack) => {
      const route = routeIsolationCases[key as keyof typeof routeIsolationCases];
      const setup = await route.setup(prisma);
      try {
        const beforeB = await prisma.storeSettings.findUnique({
          where: { storeId: setup.storeB.id },
          select: { contactEmail: true },
        });
        const writeEmail = `attack-${setup.storeA.slug}@marker.test`;
        const baselineRequest = route.call(app, setup.storeA.key, setup);
        if (route.method === 'POST') baselineRequest.send({ contactEmail: writeEmail });
        const response = await attack.apply(baselineRequest, setup.storeA, setup.storeB);
        const raw = response.text;
        for (const marker of route.markersNeverInOtherResponse(setup)) {
          expect(raw, `${key} leaked Store B marker ${marker} during ${attack.name}`).not.toContain(
            marker,
          );
        }
        if (attack.expectedCode) {
          expect([400, 401, 403]).toContain(response.status);
          expect(response.body.error).toMatchObject({ code: attack.expectedCode });
        } else if (attack.trailingWhitespace && response.status !== 200) {
          expect([400, 401, 403]).toContain(response.status);
          expect(response.body.error).toMatchObject({
            code: 'INVALID_STORE_KEY',
            message: expect.any(String),
            requestId: expect.any(String),
          });
        } else if (response.status === route.baselineStatus) {
          if (route.method === 'POST') {
            expect(response.body).toMatchObject({ updated: 1 });
            expect(
              await prisma.storeSettings.findUnique({ where: { storeId: setup.storeA.id } }),
            ).toMatchObject({ contactEmail: writeEmail });
          } else if (key === 'GET /v1/store') {
            expect(response.body).toMatchObject({
              slug: setup.storeA.slug,
              name: `Marker A ${setup.storeA.slug}`,
              settings: { contactEmail: `a-${setup.storeA.slug}@marker.test` },
            });
          } else if (key === 'GET /v1/storefront/categories') {
            expect(JSON.stringify(response.body)).toContain(`Category A ${setup.storeA.slug}`);
          } else if (key === 'GET /v1/storefront/products') {
            expect(response.body.items).toEqual(
              expect.arrayContaining([
                expect.objectContaining({ title: `Product A ${setup.storeA.slug}` }),
              ]),
            );
          } else if (key === 'GET /v1/storefront/products/:slug') {
            expect(response.body).toMatchObject({
              title: `Product A ${setup.storeA.slug}`,
              slug: `isolation-product-${setup.storeA.slug}`,
            });
          } else {
            expect(response.body).toMatchObject({
              name: `Marker A ${setup.storeA.slug}`,
              contactEmail: `a-${setup.storeA.slug}@marker.test`,
            });
          }
          expect(raw).not.toContain(setup.storeB.id);
        } else {
          expect([400, 401, 403]).toContain(response.status);
          expect(response.body.error).toMatchObject({
            code: expect.any(String),
            message: expect.any(String),
            requestId: expect.any(String),
          });
        }
        expect(
          await prisma.storeSettings.findUnique({
            where: { storeId: setup.storeB.id },
            select: { contactEmail: true },
          }),
        ).toEqual(beforeB);
      } finally {
        await cleanupStoresById(prisma, [setup.storeA.id, setup.storeB.id]);
      }
    },
  );

  it('rejects request-body tenant identifiers and leaves Store B unchanged', async () => {
    const route = routeIsolationCases['POST /v1/_test/storefront-write'];
    const setup = await route.setup(prisma);
    try {
      for (const field of ['storeId', 'store_id']) {
        const body = { contactEmail: 'changed-a@marker.test', [field]: setup.storeB.id };
        const response = await route.call(app, setup.storeA.key).send(body).expect(400);
        expect(response.body.error.code).toBe('VALIDATION_ERROR');
        expect(
          await prisma.storeSettings.findUnique({ where: { storeId: setup.storeB.id } }),
        ).toMatchObject({
          contactEmail: setup.markersB[1],
        });
      }
    } finally {
      await cleanupStoresById(prisma, [setup.storeA.id, setup.storeB.id]);
    }
  });

  it('writes settings only to the keyed store in either direction', async () => {
    const route = routeIsolationCases['POST /v1/_test/storefront-write'];
    const setup = await route.setup(prisma);
    try {
      const emailA = `a-${randomBytes(6).toString('hex')}@write.test`;
      const emailB = `b-${randomBytes(6).toString('hex')}@write.test`;
      await route.call(app, setup.storeA.key).send({ contactEmail: emailA }).expect(200);
      expect(
        await prisma.storeSettings.findUnique({ where: { storeId: setup.storeA.id } }),
      ).toMatchObject({ contactEmail: emailA });
      expect(
        await prisma.storeSettings.findUnique({ where: { storeId: setup.storeB.id } }),
      ).toMatchObject({ contactEmail: setup.markersB[1] });
      await route.call(app, setup.storeB.key).send({ contactEmail: emailB }).expect(200);
      expect(
        await prisma.storeSettings.findUnique({ where: { storeId: setup.storeB.id } }),
      ).toMatchObject({ contactEmail: emailB });
      expect(
        await prisma.storeSettings.findUnique({ where: { storeId: setup.storeA.id } }),
      ).toMatchObject({ contactEmail: emailA });
    } finally {
      await cleanupStoresById(prisma, [setup.storeA.id, setup.storeB.id]);
    }
  });

  it('keeps resolver cache results separate when stores alternate and run concurrently', async () => {
    const route = routeIsolationCases['GET /v1/store'];
    const setup = await route.setup(prisma);
    try {
      for (const store of [setup.storeA, setup.storeB, setup.storeA, setup.storeB]) {
        const response = await route.call(app, store.key).expect(200);
        expect(response.body.slug).toBe(store.slug);
      }
      const responses = await Promise.all(
        Array.from({ length: 40 }, (_, index) => {
          const store = index % 2 === 0 ? setup.storeA : setup.storeB;
          return route.call(app, store.key);
        }),
      );
      for (const [index, response] of responses.entries()) {
        expect(response.status).toBe(200);
        expect(response.body.slug).toBe(index % 2 === 0 ? setup.storeA.slug : setup.storeB.slug);
      }
    } finally {
      await cleanupStoresById(prisma, [setup.storeA.id, setup.storeB.id]);
    }
  });

  it('returns the same 404 for a Store A product slug with Store B key as for an unknown slug', async () => {
    const route = routeIsolationCases['GET /v1/storefront/products/:slug'];
    const setup = await route.setup(prisma);
    try {
      await route.call(app, setup.storeA.key, setup).expect(200);
      const crossStore = await route.call(app, setup.storeB.key, setup).expect(404);
      const unknown = await request(app.getHttpServer())
        .get('/v1/storefront/products/isolation-unknown-slug')
        .set('X-Store-Key', setup.storeA.key)
        .expect(404);
      expect(crossStore.body.error.code).toBe(unknown.body.error.code);
    } finally {
      await cleanupStoresById(prisma, [setup.storeA.id, setup.storeB.id]);
    }
  });
});
