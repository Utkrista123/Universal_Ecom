import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppConfigService } from '../../src/config/config.service.js';
import { PrismaService } from '../../src/infra/database/prisma.service.js';
import { confirmationToken } from '../../src/modules/orders/order-confirmation.js';
import { createOrderFixture } from '../support/order-fixtures.js';
import { buildMatrixFixtures, type MatrixFixtures } from './matrix-fixtures.js';
import { staffOrdersRouteIsolationCases } from './route-isolation-cases.js';

describe('order reads and fulfilment isolation', () => {
  let app: NestExpressApplication;
  let db: PrismaService;
  let fixtures: MatrixFixtures;
  let secret: string;
  const logs: string[] = [];
  const oldEnv = new Map<string, string | undefined>();

  beforeAll(async () => {
    for (const [key, value] of Object.entries({ RATE_LIMIT_MAX: '10000', LOG_LEVEL: 'info' })) {
      oldEnv.set(key, process.env[key]);
      process.env[key] = value;
    }
    const { createTestApp } = await import('../support/create-test-app.js');
    app = await createTestApp({
      loggerDestination: new Writable({
        write(chunk, _encoding, callback) {
          logs.push(String(chunk));
          callback();
        },
      }),
    });
    db = app.get(PrismaService);
    fixtures = await buildMatrixFixtures(app);
    secret = app.get(AppConfigService).settings.ORDER_CONFIRMATION_SECRET;
  });
  afterAll(async () => {
    if (fixtures) await fixtures.cleanup();
    if (app) await (await import('../support/create-test-app.js')).closeTestApp(app);
    for (const [key, value] of oldEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const client = () => request(app.getHttpServer());
  const staff = () => ({ Authorization: `Bearer ${fixtures.tokens.staffOwnerA}` });
  const customer = (token: string, key = fixtures.keys.own!) => ({
    Authorization: `Bearer ${token}`,
    'X-Store-Key': key,
  });
  const create = (customerId: string | null = null, storeId = fixtures.ids.stores[0]!) =>
    createOrderFixture(db, storeId, customerId);
  const cancel = (id: string) =>
    client()
      .patch(`/v1/staff/orders/${id}/fulfilment`)
      .set(staff())
      .send({ status: 'CANCELLED', note: 'Internal staff note' });
  function noCache(response: request.Response) {
    expect(response.headers['cache-control']).toBe('no-store');
    for (const name of ['x-store-key', 'x-order-token', 'authorization'])
      expect(String(response.headers.vary).toLowerCase()).toContain(name);
  }

  it('lists only owned orders, counts units and hides another customer even with the same email', async () => {
    const owner = await fixtures.freshCustomerPrincipal('A');
    const other = await fixtures.freshCustomerPrincipal('A');
    const order = await create(owner.customerId);
    const unrelated = await create(other.customerId);
    await create(null);
    const page = await client().get('/v1/customer/orders').set(customer(owner.token)).expect(200);
    expect(page.body.items).toHaveLength(1);
    expect(page.body.items[0]).toEqual({
      id: order.id,
      orderNumber: order.orderNumber,
      placedAt: order.placedAt.toISOString(),
      paymentStatus: 'UNPAID',
      fulfilmentStatus: 'PENDING',
      total: { amount: 3500, currency: 'NPR' },
      itemCount: 3,
    });
    noCache(page);
    const detail = await client()
      .get(`/v1/customer/orders/${order.id}`)
      .set(customer(owner.token))
      .expect(200);
    expect(Object.keys(detail.body.timeline[0]).sort()).toEqual([
      'createdAt',
      'toFulfilmentStatus',
    ]);
    for (const id of [unrelated.id, randomUUID()]) {
      const hidden = await client()
        .get(`/v1/customer/orders/${id}`)
        .set(customer(owner.token))
        .expect(404);
      expect(hidden.body.error.code).toBe('ORDER_NOT_FOUND');
      noCache(hidden);
    }
    await client().get('/v1/customer/orders').set('X-Store-Key', fixtures.keys.own!).expect(401);
    await client()
      .get(`/v1/customer/orders/${order.id}`)
      .set(customer(fixtures.tokens.customerB!, fixtures.keys.other!))
      .expect(404);
  });

  it('allows the order token header in CORS preflight', async () => {
    const origin = new URL(app.get(AppConfigService).settings.ADMIN_URL).origin;
    const result = await client()
      .options(`/v1/checkout/orders/${randomUUID()}`)
      .set('Origin', origin)
      .set('Access-Control-Request-Method', 'GET')
      .set('Access-Control-Request-Headers', 'x-store-key,x-order-token')
      .expect(204);
    expect(String(result.headers['access-control-allow-headers']).toLowerCase()).toContain(
      'x-order-token',
    );
    noCache(result);
  });

  it('uses the same 404 for guest tokens and cross-store order IDs and returns live snapshots', async () => {
    const order = await create();
    const token = confirmationToken(secret, order.storeId, order.id);
    const lookup = (id = order.id, key = fixtures.keys.own!) =>
      client().get(`/v1/checkout/orders/${id}`).set('X-Store-Key', key);
    for (const pending of [
      lookup(),
      lookup().set('X-Order-Token', 'wrong'),
      lookup(randomUUID()).set('X-Order-Token', token),
      lookup(order.id, fixtures.keys.other!).set('X-Order-Token', token),
    ]) {
      const result = await pending.expect(404);
      expect(result.body.error.code).toBe('ORDER_NOT_FOUND');
      noCache(result);
    }
    await cancel(order.id).expect(200);
    const result = await lookup().set('X-Order-Token', token).expect(200);
    expect(result.body.fulfilmentStatus).toBe('CANCELLED');
    expect(result.body.paymentStatus).toBe('UNPAID');
    expect(result.body.items[0].productTitle).toBe('Copied product');
    for (const field of ['storeId', 'cartId', 'confirmationToken', 'timeline', 'orderEvents'])
      expect(result.body).not.toHaveProperty(field);
    noCache(result);
    expect(logs.join('')).not.toContain(token);
  });

  it.each(['OWNER', 'ADMIN', 'STAFF', 'PLATFORM'] as const)(
    'allows %s on all three staff order routes',
    async (role) => {
      const token =
        role === 'PLATFORM'
          ? fixtures.tokens.platformStoreA!
          : await fixtures.freshStaffToken(role);
      const order = await create();
      for (const route of staffOrdersRouteIsolationCases) {
        const [method, template] = route.split(' ') as [string, string];
        const path = template.replace(':orderId', order.id);
        const req =
          method === 'PATCH'
            ? client().patch(path).send({ status: 'PROCESSING' })
            : client().get(path);
        const response = await req
          .set('Authorization', `Bearer ${token}`)
          .set('X-Store-Key', fixtures.keys.other!)
          .expect(200);
        noCache(response);
      }
    },
  );

  it('rejects customer tokens on staff routes and hides cross-store IDs on reads and writes', async () => {
    const otherOrder = await create(null, fixtures.ids.stores[1]!);
    for (const route of staffOrdersRouteIsolationCases) {
      const [method, template] = route.split(' ') as [string, string];
      const path = template.replace(':orderId', otherOrder.id);
      const send = () =>
        method === 'PATCH'
          ? client().patch(path).send({ status: 'CANCELLED' })
          : client().get(path);
      await send().set('Authorization', `Bearer ${fixtures.tokens.customerA}`).expect(401);
      const result = await send().set(staff()).set('X-Store-Key', fixtures.keys.other!);
      if (template.includes(':orderId')) {
        expect(result.status).toBe(404);
        expect(result.body.error.code).toBe('ORDER_NOT_FOUND');
      } else {
        expect(result.status).toBe(200);
        expect(result.body.items.map((i: { id: string }) => i.id)).not.toContain(otherOrder.id);
      }
    }
    expect(
      (await db.order.findUniqueOrThrow({ where: { id: otherOrder.id } })).fulfilmentStatus,
    ).toBe('PENDING');
  });

  it('paginates equal timestamps by ascending ID, validates cursors and filters staff lists', async () => {
    const owner = await fixtures.freshCustomerPrincipal('A');
    const orders = await Promise.all([
      create(owner.customerId),
      create(owner.customerId),
      create(owner.customerId),
    ]);
    const createdAt = new Date('2026-01-01T12:00:00.123Z');
    await db.order.updateMany({
      where: { id: { in: orders.map((o) => o.id) } },
      data: { createdAt },
    });
    const first = await client()
      .get('/v1/customer/orders?limit=2')
      .set(customer(owner.token))
      .expect(200);
    const second = await client()
      .get('/v1/customer/orders')
      .query({ limit: 2, cursor: first.body.nextCursor })
      .set(customer(owner.token))
      .expect(200);
    expect([...first.body.items, ...second.body.items].map((i: { id: string }) => i.id)).toEqual(
      orders.map((o) => o.id).sort(),
    );
    expect(second.body.nextCursor).toBeNull();
    for (const path of ['/v1/customer/orders', '/v1/staff/orders']) {
      const headers = path.includes('/customer/') ? customer(owner.token) : staff();
      for (const cursor of ['invalid', first.body.nextCursor + 'x', 'a'.repeat(513), ['a', 'b']]) {
        const result = await client().get(path).query({ cursor }).set(headers).expect(400);
        expect(result.body.error.code).toBe('INVALID_CURSOR');
      }
      await client().get(path).query({ limit: 51 }).set(headers).expect(400);
      await client().get(path).query({ unexpected: 'x' }).set(headers).expect(400);
    }
    const found = await client()
      .get('/v1/staff/orders')
      .query({
        q: String(orders[0]!.orderNumber),
        paymentStatus: 'UNPAID',
        fulfilmentStatus: 'PENDING',
      })
      .set(staff())
      .expect(200);
    expect(found.body.items.map((i: { id: string }) => i.id)).toEqual([orders[0]!.id]);
    const prefix = await client()
      .get('/v1/staff/orders')
      .query({ q: ' ORDER@EXAMPLE.' })
      .set(staff())
      .expect(200);
    expect(prefix.body.items.length).toBeGreaterThan(0);
    expect(
      prefix.body.items.every((i: { contactEmail: string }) =>
        i.contactEmail.startsWith('order@example.'),
      ),
    ).toBe(true);
    for (const q of ['%', '_', '\\']) {
      const literal = await client().get('/v1/staff/orders').query({ q }).set(staff()).expect(200);
      expect(literal.body.items).toEqual([]);
    }
    const overflow = await client()
      .get('/v1/staff/orders')
      .query({ q: '99999999999999999999' })
      .set(staff())
      .expect(200);
    expect(overflow.body.items).toEqual([]);
  });

  it('preserves microsecond boundaries and does not skip a row when the filtered anchor changes status', async () => {
    const owner = await fixtures.freshCustomerPrincipal('A');
    const orders = [
      await create(owner.customerId),
      await create(owner.customerId),
      await create(owner.customerId),
    ];
    const prefix = `cursor-${randomUUID()}`;
    for (let i = 0; i < orders.length; i++) {
      await db.order.update({
        where: { id: orders[i]!.id },
        data: {
          createdAt: `2026-01-01T12:00:00.123${300 - i * 100}Z`,
          contactEmail: `${prefix}@example.test`,
        },
      });
    }
    const query = { q: prefix, fulfilmentStatus: 'PENDING', limit: 1 };
    const first = await client().get('/v1/staff/orders').query(query).set(staff()).expect(200);
    expect(first.body.items.map((i: { id: string }) => i.id)).toEqual([orders[0]!.id]);
    await client()
      .patch(`/v1/staff/orders/${orders[0]!.id}/fulfilment`)
      .set(staff())
      .send({ status: 'PROCESSING' })
      .expect(200);
    const second = await client()
      .get('/v1/staff/orders')
      .query({ ...query, cursor: first.body.nextCursor })
      .set(staff())
      .expect(200);
    expect(second.body.items.map((i: { id: string }) => i.id)).toEqual([orders[1]!.id]);
    const third = await client()
      .get('/v1/staff/orders')
      .query({ ...query, cursor: second.body.nextCursor })
      .set(staff())
      .expect(200);
    expect(third.body.items.map((i: { id: string }) => i.id)).toEqual([orders[2]!.id]);
    expect(third.body.nextCursor).toBeNull();
  });

  it('orders events by time and ID, limits customer history and rejects invalid moves and bodies', async () => {
    const owner = await fixtures.freshCustomerPrincipal('A');
    const order = await create(owner.customerId);
    for (const status of ['PROCESSING', 'SHIPPED', 'DELIVERED']) {
      const result = await client()
        .patch(`/v1/staff/orders/${order.id}/fulfilment`)
        .set(staff())
        .send({ status, note: 'Private merchant note' })
        .expect(200);
      expect(result.body.paymentStatus).toBe('UNPAID');
      expect(result.body.fulfilmentStatus).toBe(status);
      expect(result.body.timeline.at(-1)).toMatchObject({
        type: 'STATUS_CHANGED',
        toFulfilmentStatus: status,
        actorType: 'STAFF',
        note: 'Private merchant note',
      });
      expect(result.body.timeline.every((e: Record<string, unknown>) => !('actorId' in e))).toBe(
        true,
      );
    }
    const invalid = await cancel(order.id).expect(409);
    expect(invalid.body.error.code).toBe('INVALID_ORDER_TRANSITION');
    for (const body of [
      { status: 'PAID' },
      { status: 'CANCELLED', note: 'a'.repeat(501) },
      { status: 'CANCELLED', paymentStatus: 'PAID' },
    ])
      await client()
        .patch(`/v1/staff/orders/${order.id}/fulfilment`)
        .set(staff())
        .send(body)
        .expect(400);
    const timeline = await db.orderEvent.findMany({
      where: { orderId: order.id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const detail = await client()
      .get(`/v1/customer/orders/${order.id}`)
      .set(customer(owner.token))
      .expect(200);
    expect(detail.body.timeline).toEqual(
      timeline.map((e) => ({
        toFulfilmentStatus: e.toFulfilmentStatus,
        createdAt: e.createdAt.toISOString(),
      })),
    );
    expect(JSON.stringify(detail.body)).not.toContain('Private merchant note');
    expect(timeline.slice(1).every((e) => e.actorId === fixtures.ids.staffOwner)).toBe(true);
  });

  it('restocks repeated tracked variants once across two cancels, skipping null and currently untracked variants', async () => {
    const tracked = await fixtures.createCatalogFixture(
      'A',
      'GET /v1/staff/catalog/products/:productId',
    );
    const untracked = await fixtures.createCatalogFixture(
      'A',
      'GET /v1/staff/catalog/products/:productId',
    );
    await db.variant.update({ where: { id: untracked.variantId }, data: { trackStock: false } });
    const before = await db.inventoryLevel.findUniqueOrThrow({
      where: {
        storeId_variantId: { storeId: fixtures.ids.stores[0]!, variantId: tracked.variantId },
      },
    });
    const untrackedBefore = await db.inventoryLevel.findUniqueOrThrow({
      where: {
        storeId_variantId: { storeId: fixtures.ids.stores[0]!, variantId: untracked.variantId },
      },
    });
    const order = await createOrderFixture(db, fixtures.ids.stores[0]!, null, [
      { variantId: tracked.variantId, quantity: 2 },
      { variantId: tracked.variantId, quantity: 3 },
      { variantId: untracked.variantId, quantity: 4 },
      { variantId: null, quantity: 1 },
    ]);
    const results = await Promise.all([cancel(order.id), cancel(order.id)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(['ORDER_STATE_CHANGED', 'INVALID_ORDER_TRANSITION']).toContain(
      results.find((r) => r.status === 409)!.body.error.code,
    );
    expect(
      (await db.inventoryLevel.findUniqueOrThrow({ where: { id: before.id } })).quantityOnHand,
    ).toBe(before.quantityOnHand + 5);
    expect(
      (await db.inventoryLevel.findUniqueOrThrow({ where: { id: untrackedBefore.id } }))
        .quantityOnHand,
    ).toBe(untrackedBefore.quantityOnHand);
    expect(
      await db.orderEvent.count({ where: { orderId: order.id, type: 'STATUS_CHANGED' } }),
    ).toBe(1);
    expect(
      (await db.order.findUniqueOrThrow({ where: { id: order.id } })).cancelledAt,
    ).not.toBeNull();
  });

  it('rolls back status, prior increments and events on missing tracked inventory and logs only IDs', async () => {
    const variants = await Promise.all([
      fixtures.createCatalogFixture('A', 'GET /v1/staff/catalog/products/:productId'),
      fixtures.createCatalogFixture('A', 'GET /v1/staff/catalog/products/:productId'),
    ]);
    variants.sort((a, b) => a.variantId.localeCompare(b.variantId));
    const [good, missing] = variants;
    const before = await db.inventoryLevel.findFirstOrThrow({
      where: { variantId: good!.variantId },
    });
    await db.inventoryLevel.deleteMany({ where: { variantId: missing!.variantId } });
    const order = await createOrderFixture(
      db,
      fixtures.ids.stores[0]!,
      null,
      variants.map((v) => ({ variantId: v.variantId, quantity: 2 })),
    );
    const response = await cancel(order.id).expect(503);
    expect(response.body.error.code).toBe('RESTOCK_FAILED');
    const unchanged = await db.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(unchanged.fulfilmentStatus).toBe('PENDING');
    expect(unchanged.cancelledAt).toBeNull();
    expect(
      (await db.inventoryLevel.findUniqueOrThrow({ where: { id: before.id } })).quantityOnHand,
    ).toBe(before.quantityOnHand);
    expect(
      await db.orderEvent.count({ where: { orderId: order.id, type: 'STATUS_CHANGED' } }),
    ).toBe(0);
    const restockLog = logs
      .flatMap((chunk) => chunk.trim().split('\n'))
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .find((row) => row.msg === 'Order restock failed' && row.orderId === order.id);
    expect(restockLog).toMatchObject({
      level: 50,
      orderId: order.id,
      variantId: missing!.variantId,
    });
    expect(JSON.stringify(restockLog)).not.toContain(order.contactEmail);
    expect(restockLog).not.toHaveProperty('err');
  });
});
