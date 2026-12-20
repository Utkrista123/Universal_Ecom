import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { expected, ROUTE_GROUPS, type KeyKind, type TokenKind } from './auth-expectations.js';
import { discoverRoutes } from './discover-routes.js';

const TOKENS: TokenKind[] = [
  'none',
  'customerA',
  'customerB',
  'staffOwnerA',
  'platformNull',
  'platformStoreA',
];
const KEYS: KeyKind[] = ['none', 'own', 'other', 'malformed', 'revoked'];
const GROUPS = new Set([
  'global-open',
  'storefront-public',
  'storefront-open',
  'storefront-customer',
]);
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
  if (path === 'POST /v1/staff/auth/login') return { body: {}, intentionallyMinimal: true };
  if (path === 'POST /v1/staff/auth/refresh' || path === 'POST /v1/staff/auth/logout')
    return { body: {}, intentionallyMinimal: true };
  if (path.startsWith('POST /v1/customer/auth/')) return { body: {}, intentionallyMinimal: true };
  if (path === 'PATCH /v1/customer/me') return { body: {}, intentionallyMinimal: true };
  return { intentionallyMinimal: false };
}

describe('storefront and global-open auth matrix', () => {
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
    app = await appSupport.createTestApp();
    const { AppConfigService } = await import('../../src/config/config.service.js');
    const { buildMatrixFixtures } = await import('./matrix-fixtures.js');
    const effectiveStaffLimit = app.get(AppConfigService).settings.STAFF_AUTH_RATE_LIMIT_MAX;
    expect(effectiveStaffLimit, 'Expected raised staff throttle limit for matrix requests').toBe(
      1000,
    );
    fixture = await buildMatrixFixtures(app);
  });
  afterAll(async () => {
    if (fixture) await fixture.cleanup();
    if (app) await closeTestApp(app);
    for (const [name, value] of previousEnv) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  const cases = Object.keys(ROUTE_GROUPS).filter((route) => GROUPS.has(ROUTE_GROUPS[route] ?? ''));
  const matrix = cases.flatMap((route) =>
    TOKENS.flatMap((token) => KEYS.map((key) => ({ route, token, key }))),
  );

  it.each(matrix)('$route | $token | $key', async ({ route, token, key }) => {
    const discovered = discoverRoutes(app).find((entry) => entry.path === route);
    expect(discovered, `Route missing from discovery: ${route}`).toBeDefined();
    const [method, path] = route.split(' ', 2) as [string, string];
    const body = routeBody(route);
    const client = request(app.getHttpServer());
    const test =
      method === 'GET'
        ? client.get(path)
        : method === 'PATCH'
          ? client.patch(path)
          : method === 'DELETE'
            ? client.delete(path)
            : client.post(path);
    const ip = `198.51.100.${1 + Math.floor(Math.random() * 200)}`;
    test.set('X-Forwarded-For', ip);
    const group = ROUTE_GROUPS[route]!;
    const disposablePrincipal =
      token === 'customerA' || token === 'customerB'
        ? await fixture.freshCustomerPrincipal(token === 'customerA' ? 'A' : 'B')
        : undefined;
    const tokenValue = disposablePrincipal?.token ?? fixture.tokens[token];
    const keyValue = fixture.keys[key];
    if (tokenValue) test.set('Authorization', `Bearer ${tokenValue}`);
    if (keyValue) test.set('X-Store-Key', keyValue);
    if (body.body) test.send(body.body);
    const response = await test;
    const result = expected(ROUTE_GROUPS[route]!, token, key);
    if ('notApplicable' in result)
      throw new Error(`${route} | ${token} | ${key}: ${result.notApplicable}`);
    if ('status' in result) {
      expect(response.status).toBe(result.status);
      expect(response.body?.error?.code).toBe(result.code);
    } else if (group === 'global-open') {
      const baseline = await sendRequest(route, null, null);
      expect(baseline.status, `${route} no-token/no-key baseline was rate limited`).not.toBe(429);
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
    }
  });

  async function sendRequest(route: string, token: string | null, key: string | null) {
    const [method, path] = route.split(' ', 2) as [string, string];
    const requestBuilder =
      method === 'GET'
        ? request(app.getHttpServer()).get(path)
        : method === 'PATCH'
          ? request(app.getHttpServer()).patch(path)
          : request(app.getHttpServer()).post(path);
    if (token) requestBuilder.set('Authorization', `Bearer ${token}`);
    if (key) requestBuilder.set('X-Store-Key', key);
    const body = routeBody(route);
    if (body.body) requestBuilder.send(body.body);
    return requestBuilder;
  }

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
