import { PrismaService } from '../../src/infra/database/prisma.service.js';
import { createOrderFixture } from '../support/order-fixtures.js';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { expected, ROUTE_GROUPS, type KeyKind, type TokenKind } from './auth-expectations.js';
import { discoverRoutes } from './discover-routes.js';

const TABLE_TOKENS: TokenKind[] = [
  'none',
  'customerA',
  'customerB',
  'staffOwnerA',
  'platformNull',
  'platformStoreA',
];
const TABLE_KEYS: KeyKind[] = ['none', 'own', 'other', 'malformed', 'revoked'];
const TOKENS: TokenKind[] = [...TABLE_TOKENS];
const KEYS: KeyKind[] = [...TABLE_KEYS];
const EXCLUDED_ROUTES: Record<string, string> = {
  'POST /v1/staff/auth/switch-store':
    'changes the staff session active store; covered by staff auth tests',
  'POST /v1/platform/stores': 'creates a store and audit row; covered by platform admin tests',
  'PATCH /v1/platform/stores/:storeId/status': 'changes store status and writes an audit row',
  'POST /v1/platform/stores/:storeId/domains': 'creates a domain and writes an audit row',
  'DELETE /v1/platform/stores/:storeId/domains/:domainId':
    'deletes a domain and writes an audit row',
  'PATCH /v1/platform/stores/:storeId/domains/:domainId/primary':
    'changes domain state and writes an audit row',
  'POST /v1/platform/stores/:storeId/api-keys': 'creates a store key and writes an audit row',
  'DELETE /v1/platform/stores/:storeId/api-keys/:keyId':
    'revokes a store key and writes an audit row',
};
const AUTH_REJECTIONS = new Set([
  'AUTH_REQUIRED',
  'INVALID_ACCESS_TOKEN',
  'ACCESS_TOKEN_EXPIRED',
  'NO_ACTIVE_STORE',
  'STORE_KEY_REQUIRED',
  'INVALID_STORE_KEY',
  'FORBIDDEN',
]);

function routeBody(path: string): {
  body?: Record<string, unknown>;
  intentionallyMinimal: boolean;
} {
  if (path === 'PATCH /v1/staff/orders/:orderId/fulfilment')
    return { body: { status: 'PROCESSING' }, intentionallyMinimal: false };
  if (path === 'POST /v1/checkout/orders') return { body: {}, intentionallyMinimal: true };
  if (path === 'POST /v1/staff/auth/login') return { body: {}, intentionallyMinimal: true };
  if (path === 'POST /v1/staff/auth/refresh' || path === 'POST /v1/staff/auth/logout')
    return { body: {}, intentionallyMinimal: true };
  if (path.startsWith('POST /v1/customer/auth/')) return { body: {}, intentionallyMinimal: true };
  if (path === 'PATCH /v1/customer/me') return { body: {}, intentionallyMinimal: true };
  if (path.includes('/v1/staff/catalog/')) return { body: {}, intentionallyMinimal: true };
  return { intentionallyMinimal: false };
}

describe('auth matrix', () => {
  vi.setConfig({ testTimeout: 30_000 });
  let app: NestExpressApplication;
  let fixture: Awaited<ReturnType<(typeof import('./matrix-fixtures.js'))['buildMatrixFixtures']>>;
  let closeTestApp: typeof import('../support/create-test-app.js').closeTestApp;
  const previousEnv = new Map<string, string | undefined>();

  beforeAll(async () => {
    const overrides = {
      STAFF_AUTH_RATE_LIMIT_MAX: '1000',
      STAFF_AUTH_RATE_LIMIT_TTL_SECONDS: '60',
      PLATFORM_READ_RATE_LIMIT_MAX: '1000',
      PLATFORM_WRITE_RATE_LIMIT_MAX: '1000',
      PLATFORM_RATE_LIMIT_TTL_SECONDS: '60',
      AUTH_RATE_LIMIT_MAX: '10000',
      AUTH_RATE_LIMIT_TTL_SECONDS: '60',
      RATE_LIMIT_MAX: '10000',
    };
    for (const [name, value] of Object.entries(overrides)) {
      previousEnv.set(name, process.env[name]);
      process.env[name] = value;
    }
    const appSupport = await import('../support/create-test-app.js');
    closeTestApp = appSupport.closeTestApp;
    const { TestSupportModule } = await import('../support/test-support.module.js');
    app = await appSupport.createTestApp({ imports: [TestSupportModule] });
    const { AppConfigService } = await import('../../src/config/config.service.js');
    const { buildMatrixFixtures } = await import('./matrix-fixtures.js');
    const effectiveStaffLimit = app.get(AppConfigService).settings.STAFF_AUTH_RATE_LIMIT_MAX;
    expect(effectiveStaffLimit, 'Expected raised staff throttle limit for matrix requests').toBe(
      1000,
    );
    fixture = await buildMatrixFixtures(app);
  });
  afterAll(async () => {
    try {
      const tableCells = Object.keys(ROUTE_GROUPS).flatMap((route) =>
        TABLE_TOKENS.flatMap((token) => TABLE_KEYS.map((key) => cellKey(route, token, key))),
      );
      const expectedExecuted = new Set(
        tableCells.filter((cell) => !excludedSuccessCells.has(cell)),
      );
      expect(
        [...executedCells].sort(),
        'Executed matrix cells differ from the declared table minus success exclusions',
      ).toEqual([...expectedExecuted].sort());
    } finally {
      if (fixture) await fixture.cleanup();
      if (app) await closeTestApp(app);
      for (const [name, value] of previousEnv) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });

  const cellKey = (route: string, token: TokenKind, key: KeyKind) => `${route}|${token}|${key}`;
  const excludedSuccessCells = new Map<string, string>();
  for (const [route, reason] of Object.entries(EXCLUDED_ROUTES)) {
    for (const token of TABLE_TOKENS) {
      for (const key of TABLE_KEYS) {
        const cell = expected(ROUTE_GROUPS[route]!, token, key);
        if ('ok' in cell) excludedSuccessCells.set(cellKey(route, token, key), reason);
      }
    }
  }
  const cases = Object.keys(ROUTE_GROUPS);
  const matrix = cases.flatMap((route) =>
    TOKENS.flatMap((token) =>
      KEYS.filter((key) => !excludedSuccessCells.has(cellKey(route, token, key))).map((key) => ({
        route,
        token,
        key,
      })),
    ),
  );
  const executedCells = new Set<string>();

  it.each(matrix)('$route | $token | $key', async ({ route, token, key }) => {
    executedCells.add(cellKey(route, token, key));
    const discovered = discoverRoutes(app).find((entry) => entry.path === route);
    expect(discovered, `Route missing from discovery: ${route}`).toBeDefined();
    const result = expected(ROUTE_GROUPS[route]!, token, key);
    const catalogFixture =
      route.includes('/v1/staff/catalog/') &&
      (token === 'staffOwnerA' || token === 'platformStoreA') &&
      'ok' in result
        ? await fixture.createCatalogFixture('A', route)
        : undefined;
    try {
      const disposablePrincipal =
        token === 'customerA' || token === 'customerB'
          ? await fixture.freshCustomerPrincipal(token === 'customerA' ? 'A' : 'B')
          : undefined;
      const order =
        route.includes(':orderId') && !route.includes('/checkout/') && 'ok' in result
          ? await createOrderFixture(
              app.get(PrismaService),
              fixture.ids.stores[token === 'customerB' ? 1 : 0]!,
              disposablePrincipal?.customerId ?? null,
            )
          : undefined;
      const [method, pathTemplate] = route.split(' ', 2) as [string, string];
      const path = pathTemplate
        .replaceAll(':storeId', fixture.ids.stores[0]!)
        .replaceAll(':orderId', order?.id ?? randomUUID())
        .replaceAll(':itemId', randomUUID())
        .replaceAll(':domainId', randomUUID())
        .replaceAll(':keyId', randomUUID())
        .replaceAll(':categoryId', catalogFixture?.categoryId ?? randomUUID())
        .replaceAll(':productId', catalogFixture?.productId ?? randomUUID())
        .replaceAll(':variantId', catalogFixture?.variantId ?? randomUUID())
        .replaceAll(':imageId', catalogFixture?.imageId ?? randomUUID());
      const body = routeBody(route);
      const client = request(app.getHttpServer());
      const test =
        method === 'GET'
          ? client.get(path)
          : method === 'PATCH'
            ? client.patch(path)
            : method === 'PUT'
              ? client.put(path)
              : method === 'DELETE'
                ? client.delete(path)
                : client.post(path);
      const ip = `198.51.100.${1 + Math.floor(Math.random() * 200)}`;
      test.set('X-Forwarded-For', ip);
      const group = ROUTE_GROUPS[route]!;
      const tokenValue = disposablePrincipal?.token ?? fixture.tokens[token];
      const keyValue = fixture.keys[key];
      if (tokenValue) test.set('Authorization', `Bearer ${tokenValue}`);
      if (keyValue) test.set('X-Store-Key', keyValue);
      if (body.body) test.send(body.body);
      const response = await test;
      if (body.intentionallyMinimal && response.status === 400)
        expect(response.body?.error?.code).toBe('VALIDATION_ERROR');
      if ('notApplicable' in result)
        throw new Error(`${route} | ${token} | ${key}: ${result.notApplicable}`);
      if ('status' in result) {
        expect(response.status).toBe(result.status);
        expect(response.body?.error?.code).toBe(result.code);
      } else if (route === 'POST /v1/checkout/orders') {
        // All 30 auth cells share the checkout throttle. Assert validation directly without extra baseline requests.
        expect(response.status).toBe(400);
        expect(response.body.error.code).toBe('VALIDATION_ERROR');
      } else if (group.startsWith('global-')) {
        const baseline = await sendRequest(route, null, null);
        expect(baseline.status, `${route} no-token/no-key baseline was rate limited`).not.toBe(429);
        if (body.intentionallyMinimal && baseline.status === 400)
          expect(baseline.body?.error?.code).toBe('VALIDATION_ERROR');
        const errorCode = response.body?.error?.code;
        expect(AUTH_REJECTIONS.has(errorCode)).toBe(false);
        expect(response.status).toBe(baseline.status);
        expect(errorCode ?? null).toBe(baseline.body?.error?.code ?? null);
      } else if (group.startsWith('storefront-') && group !== 'storefront-customer') {
        const baseline = await sendRequest(route, null, keyValue);
        expect(baseline.status, `${route} storefront baseline was rate limited`).not.toBe(429);
        if (body.intentionallyMinimal && baseline.status === 400)
          expect(baseline.body?.error?.code).toBe('VALIDATION_ERROR');
        const errorCode = response.body?.error?.code;
        expect(AUTH_REJECTIONS.has(errorCode)).toBe(false);
        expect(response.status).toBe(baseline.status);
        expect(errorCode ?? null).toBe(baseline.body?.error?.code ?? null);
      } else {
        expect(
          response.status < 400 || (body.intentionallyMinimal && response.status === 400),
          `${route} | ${token} | ${key}: status=${response.status} errorCode=${response.body?.error?.code ?? 'none'}`,
        ).toBe(true);
        expect([401, 403]).not.toContain(response.status);
        if (route === 'GET /v1/customer/me' && disposablePrincipal) {
          expect(response.body.id).toBe(disposablePrincipal.customerId);
        }
        if (route === 'GET /v1/staff/auth/me' && result.ok) await assertStaffPrincipal(token);
        if (route === 'GET /v1/staff/example' && result.ok) {
          if (token === 'staffOwnerA')
            expect(response.body).toMatchObject({
              storeId: fixture.ids.stores[0],
              role: 'OWNER',
              isPlatformAdmin: false,
            });
          if (token === 'platformStoreA')
            expect(response.body).toMatchObject({
              storeId: fixture.ids.stores[0],
              role: null,
              isPlatformAdmin: true,
            });
        }
        if (route === 'GET /v1/platform/stores' && result.ok) {
          expect(response.body.items).toBeInstanceOf(Array);
          await assertStaffPrincipal(token);
        }
      }
    } finally {
      await catalogFixture?.cleanup();
    }
  });

  async function sendRequest(route: string, token: string | null, key: string | null) {
    const [method, pathTemplate] = route.split(' ', 2) as [string, string];
    const path = pathTemplate
      .replaceAll(':orderId', randomUUID())
      .replaceAll(':storeId', fixture.ids.stores[0]!)
      .replaceAll(':itemId', randomUUID())
      .replaceAll(':domainId', randomUUID())
      .replaceAll(':keyId', randomUUID())
      .replaceAll(':categoryId', randomUUID())
      .replaceAll(':productId', randomUUID())
      .replaceAll(':variantId', randomUUID())
      .replaceAll(':imageId', randomUUID());
    const requestBuilder =
      method === 'GET'
        ? request(app.getHttpServer()).get(path)
        : method === 'PATCH'
          ? request(app.getHttpServer()).patch(path)
          : method === 'PUT'
            ? request(app.getHttpServer()).put(path)
            : method === 'DELETE'
              ? request(app.getHttpServer()).delete(path)
              : request(app.getHttpServer()).post(path);
    if (token) requestBuilder.set('Authorization', `Bearer ${token}`);
    if (key) requestBuilder.set('X-Store-Key', key);
    const body = routeBody(route);
    if (body.body) requestBuilder.send(body.body);
    return requestBuilder;
  }

  it('keeps guest carts unbound and rejects supplied invalid credentials', async () => {
    const key = fixture.keys.own!;
    const client = request(app.getHttpServer());
    const created = await client.post('/v1/cart').set('X-Store-Key', key).expect(201);
    const read = () =>
      client.get('/v1/cart').set('X-Store-Key', key).set('X-Cart-Token', created.body.cartToken);
    await read()
      .set('Authorization', 'Bearer ' + (await fixture.freshCustomerToken('A')))
      .expect(200);
    await read().set('Authorization', 'malformed').expect(401);
    await read()
      .set('Authorization', 'Bearer ' + (await fixture.freshCustomerToken('B')))
      .expect(401);
    await read().expect(200);
  });

  it('binds a new customer cart and hides it from guests and other customers', async () => {
    const key = fixture.keys.own!;
    const owner = await fixture.freshCustomerToken('A');
    const { token: other } = await fixture.freshCustomerPrincipal('A');
    const client = request(app.getHttpServer());
    const created = await client
      .post('/v1/cart')
      .set('X-Store-Key', key)
      .set('Authorization', 'Bearer ' + owner)
      .expect(201);
    const read = () =>
      client.get('/v1/cart').set('X-Store-Key', key).set('X-Cart-Token', created.body.cartToken);
    await read().expect(404);
    await read()
      .set('Authorization', 'Bearer ' + other)
      .expect(404);
    await read()
      .set('Authorization', 'Bearer ' + owner)
      .expect(200);
  });

  it('returns 404 when Store B staff requests a Store A catalog id', async () => {
    const catalog = await fixture.createCatalogFixture(
      'A',
      'GET /v1/staff/catalog/products/:productId',
    );
    try {
      const response = await request(app.getHttpServer())
        .get(`/v1/staff/catalog/products/${catalog.productId}`)
        .set('Authorization', `Bearer ${fixture.storeBStaffToken}`)
        .expect(404);
      expect(response.body.error.code).toBe('NOT_FOUND');
    } finally {
      await catalog.cleanup();
    }
  });

  async function assertStaffPrincipal(token: TokenKind) {
    // Verifies this token's principal via /me; the protected route may not return principal fields.
    const expectedPrincipals: Partial<
      Record<TokenKind, { userId: string; storeId: string | null; role: string | null }>
    > = {
      staffOwnerA: {
        userId: fixture.ids.staffOwner,
        storeId: fixture.ids.stores[0]!,
        role: 'OWNER',
      },
      platformNull: { userId: fixture.ids.platformNull, storeId: null, role: null },
      platformStoreA: {
        userId: fixture.ids.platformStoreA,
        storeId: fixture.ids.stores[0]!,
        role: null,
      },
    };
    const expectedPrincipal = expectedPrincipals[token];
    if (!expectedPrincipal) throw new Error(`No staff principal expectation for ${token}`);
    const response = await request(app.getHttpServer())
      .get('/v1/staff/auth/me')
      .set('Authorization', `Bearer ${fixture.tokens[token]}`);
    expect(
      response.status,
      `staff principal lookup for ${token}: ${JSON.stringify(response.body)}`,
    ).toBe(200);
    expect(response.body.user.id).toBe(expectedPrincipal.userId);
    expect(response.body.activeStore?.id ?? null).toBe(expectedPrincipal.storeId);
    expect(response.body.role).toBe(expectedPrincipal.role);
  }

  it('declares every matrix cell and covers every expectation group', () => {
    for (const route of Object.keys(ROUTE_GROUPS)) {
      for (const token of TABLE_TOKENS) {
        for (const key of TABLE_KEYS) {
          const cell = expected(ROUTE_GROUPS[route]!, token, key);
          expect(cell, `Missing expectation for ${cellKey(route, token, key)}`).toBeDefined();
          if ('notApplicable' in cell)
            expect(
              cell.notApplicable.trim(),
              `Missing notApplicable reason for ${cellKey(route, token, key)}`,
            ).not.toBe('');
        }
      }
    }
    for (const [cell, reason] of excludedSuccessCells) {
      expect(reason.trim(), `Missing exclusion reason for ${cell}`).not.toBe('');
      expect(cell).toMatch(/^(POST|PATCH|DELETE) \/v1\//);
    }
    const groups = new Set(Object.values(ROUTE_GROUPS));
    for (const group of groups)
      expect(
        cases.some((route) => ROUTE_GROUPS[route] === group),
        `No matrix coverage for expectation group ${group}`,
      ).toBe(true);
    for (const route of Object.keys(EXCLUDED_ROUTES))
      expect(
        ROUTE_GROUPS[route],
        `Excluded route is not declared in ROUTE_GROUPS: ${route}`,
      ).toBeDefined();
  });

  it.each([
    ['customerA' as const, 'own' as const, 0],
    ['customerB' as const, 'other' as const, 1],
  ])(
    'returns the authenticated %s customer principal on GET /v1/customer/me',
    async (token, key, customerIndex) => {
      const customerId = fixture.ids.customers[customerIndex];
      const response = await request(app.getHttpServer())
        .get('/v1/customer/me')
        .set('Authorization', `Bearer ${fixture.tokens[token]}`)
        .set('X-Store-Key', fixture.keys[key]!)
        .set('X-Request-Id', randomUUID());
      expect(
        response.status,
        `GET /v1/customer/me errorCode=${response.body?.error?.code ?? 'none'} body=${JSON.stringify(response.body)}`,
      ).toBe(200);
      expect(response.body.id).toBe(customerId);
    },
  );
});
