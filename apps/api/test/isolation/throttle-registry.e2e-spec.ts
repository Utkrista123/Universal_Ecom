import { randomBytes } from 'node:crypto';
import { Writable } from 'node:stream';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  THROTTLER_LIMIT,
  THROTTLER_SKIP,
  THROTTLER_TTL,
} from '@nestjs/throttler/dist/throttler.constants.js';
import { getOptionsToken, type ThrottlerModuleOptions } from '@nestjs/throttler';
import type { DestinationStream } from 'pino';
import { PrismaService } from '../../src/infra/database/prisma.service.js';
import { generateStoreKey } from '../../src/modules/stores/store-key.js';
import {
  createTestStoreFixture,
  cleanupTestStoreFixtures,
  type TestStoreFixture,
} from '../support/store-fixtures.js';
import {
  ROUTE_GROUPS,
  expected,
  type Group,
  type KeyKind,
  type TokenKind,
} from './auth-expectations.js';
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
const HEALTH_EXEMPT = ['GET /v1/health/live', 'GET /v1/health/ready'] as const;

async function routeThrottle(
  route: ReturnType<typeof discoverRoutes>[number],
  app: NestExpressApplication,
): Promise<string[]> {
  const known = [
    'default',
    'staffLogin',
    'staffRefresh',
    'staffOther',
    'platformRead',
    'platformWrite',
  ];
  const metadata = (key: string, name: string) =>
    Reflect.getMetadata(key + name, route.handler) ??
    Reflect.getMetadata(key + name, route.controller);
  if (known.some((name) => metadata(THROTTLER_SKIP, name))) return ['SkipThrottle'];
  const explicit = known.filter(
    (name) =>
      metadata(THROTTLER_LIMIT, name) !== undefined || metadata(THROTTLER_TTL, name) !== undefined,
  );
  if (explicit.length) return explicit;
  const options = app.get<ThrottlerModuleOptions>(getOptionsToken());
  const throttlers = Array.isArray(options) ? options : options.throttlers;
  const context = {
    getClass: () => route.controller,
    getHandler: () => route.handler,
    switchToHttp: () => ({ getRequest: () => ({ method: route.path.split(' ', 1)[0], body: {} }) }),
  } as never;
  const active: string[] = [];
  for (const throttler of throttlers) {
    if (!throttler.skipIf || !(await throttler.skipIf(context)))
      active.push(throttler.name ?? 'default');
  }
  return active;
}

function validCell(cell: unknown): boolean {
  if (!cell || typeof cell !== 'object') return false;
  const value = cell as Record<string, unknown>;
  if (value.ok === true) return Object.keys(value).length === 1;
  if (typeof value.status === 'number')
    return (
      Number.isInteger(value.status) &&
      value.status > 0 &&
      typeof value.code === 'string' &&
      value.code.trim().length > 0
    );
  if (typeof value.notApplicable === 'string') {
    const reason = value.notApplicable.trim().toLowerCase();
    return (
      reason.length >= 12 &&
      !['n/a', 'na', 'todo', 'tbd', 'unknown', 'not applicable'].includes(reason)
    );
  }
  return false;
}

function explicitRouteBuckets(route: ReturnType<typeof discoverRoutes>[number]): string[] {
  const names = [
    'default',
    'staffLogin',
    'staffRefresh',
    'staffOther',
    'platformRead',
    'platformWrite',
  ];
  return names.filter(
    (name) =>
      Reflect.getMetadata(THROTTLER_LIMIT + name, route.handler) !== undefined ||
      Reflect.getMetadata(THROTTLER_TTL + name, route.handler) !== undefined,
  );
}

describe('route throttle inventory and auth expectation assertions', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let store: TestStoreFixture;
  let revokedKey = '';
  let unknownKey = '';
  const logChunks: string[] = [];
  const oldEnv = new Map<string, string | undefined>();

  beforeAll(async () => {
    for (const [name, value] of Object.entries({
      LOG_LEVEL: 'info',
      AUTH_RATE_LIMIT_MAX: '10000',
      STAFF_AUTH_RATE_LIMIT_MAX: '1000',
      PLATFORM_READ_RATE_LIMIT_MAX: '1000',
      PLATFORM_WRITE_RATE_LIMIT_MAX: '1000',
      RATE_LIMIT_MAX: '10000',
    })) {
      oldEnv.set(name, process.env[name]);
      process.env[name] = value;
    }
    const destination = new Writable({
      write(chunk, _encoding, callback) {
        logChunks.push(String(chunk));
        callback();
      },
    }) as DestinationStream;
    const appSupport = await import('../support/create-test-app.js');
    const { TestSupportModule } = await import('../support/test-support.module.js');
    app = await appSupport.createTestApp({
      imports: [TestSupportModule],
      loggerDestination: destination,
    });
    prisma = app.get(PrismaService);
    store = await createTestStoreFixture(prisma);
    const revoked = generateStoreKey();
    revokedKey = revoked.key;
    await prisma.storeApiKey.create({
      data: {
        storeId: store.id,
        name: `revoked-${randomBytes(4).toString('hex')}`,
        keyPrefix: revoked.prefix,
        keyHash: revoked.hash,
        revokedAt: new Date(),
      },
    });
    unknownKey = generateStoreKey().key;
  });
  afterAll(async () => {
    if (store) await cleanupTestStoreFixtures(prisma, [store]);
    if (app) await (await import('../support/create-test-app.js')).closeTestApp(app);
    for (const [name, value] of oldEnv) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it('requires every discovered route to have its intended throttle bucket or explicit health exemption', async () => {
    const routes = discoverRoutes(app).filter(
      (route) => !route.path.split(' ', 2)[1]?.startsWith('/v1/_test/'),
    );
    const byPath = new Map(routes.map((route) => [route.path, route]));
    for (const exempt of HEALTH_EXEMPT) {
      expect(byPath.has(exempt), `Declared health exemption no longer exists: ${exempt}`).toBe(
        true,
      );
      expect(await routeThrottle(byPath.get(exempt)!, app)).toEqual(['SkipThrottle']);
    }
    const expectedBucket = (path: string, group: Group): string[] => {
      if (HEALTH_EXEMPT.includes(path as (typeof HEALTH_EXEMPT)[number])) return ['SkipThrottle'];
      if (group === 'global-staff-login') return ['default', 'staffLogin'];
      if (group === 'global-staff-refresh') return ['default', 'staffRefresh'];
      if (group.startsWith('global-staff-')) return ['default', 'staffOther'];
      if (group.startsWith('staff-'))
        return path.includes('/staff/auth/') ? ['default', 'staffOther'] : ['default'];
      if (group === 'platform') return [path.startsWith('GET ') ? 'platformRead' : 'platformWrite'];
      if (group.startsWith('storefront-') && path.startsWith('POST /v1/customer/auth/'))
        return ['default'];
      return ['default'];
    };
    for (const route of routes) {
      const group = ROUTE_GROUPS[route.path];
      expect(
        group,
        `Discovered route has no declared expectation group: ${route.path}`,
      ).toBeDefined();
      const actual = await routeThrottle(route, app);
      expect(actual, `${route.path} has no throttle bucket or declared reason`).not.toEqual([]);
      expect(actual, `Unexpected throttle bucket for ${route.path}`).toEqual(
        expectedBucket(route.path, group!),
      );
      if (route.path === 'GET /v1/checkout/orders/:orderId') {
        expect(Reflect.getMetadata(THROTTLER_LIMIT + 'default', route.handler)).toBe(60);
        expect(Reflect.getMetadata(THROTTLER_TTL + 'default', route.handler)).toBe(60000);
      }
      if (group === 'storefront-optional') {
        const read = route.path === 'GET /v1/cart';
        expect(Reflect.getMetadata(THROTTLER_LIMIT + 'default', route.handler)).toBe(
          read
            ? undefined
            : route.path === 'POST /v1/checkout/orders'
              ? 30
              : route.path === 'POST /v1/cart'
                ? 60
                : 120,
        );
        expect(Reflect.getMetadata(THROTTLER_TTL + 'default', route.handler)).toBe(
          read ? undefined : 60000,
        );
      }
      if (route.path.startsWith('POST /v1/customer/auth/')) {
        expect(
          explicitRouteBuckets(route),
          `${route.path} must declare its customer auth throttle override`,
        ).toContain('default');
      }
    }
    for (const route of Object.keys(ROUTE_GROUPS))
      expect(byPath.has(route), `Declared route no longer exists: ${route}`).toBe(true);
  });

  it('requires a declared outcome for every token and key cell, and rejects placeholder reasons', () => {
    for (const group of new Set(Object.values(ROUTE_GROUPS))) {
      for (const token of TOKENS)
        for (const key of KEYS) {
          const cell = expected(group, token, key);
          expect(
            validCell(cell),
            `Missing or invalid expectation: ${group} | ${token} | ${key}: ${JSON.stringify(cell)}`,
          ).toBe(true);
        }
    }
    expect(
      validCell({ notApplicable: '' }),
      'Blank notApplicable reason must fail validation',
    ).toBe(false);
    expect(
      validCell({ notApplicable: 'TODO' }),
      'Placeholder notApplicable reason must fail validation',
    ).toBe(false);
    expect(validCell({ notApplicable: 'Not relevant here because this is a global route.' })).toBe(
      true,
    );
  });

  it('returns equivalent invalid-key responses for malformed, revoked, and unknown well-formed keys', async () => {
    const cases = [
      ['malformed', 'bad-key'],
      ['revoked', revokedKey],
      ['unknown', unknownKey],
    ] as const;
    const responses = [];
    for (const [name, key] of cases) {
      const response = await request(app.getHttpServer()).get('/v1/store').set('X-Store-Key', key);
      responses.push({ name, status: response.status, body: response.body });
    }
    const normalized = responses.map(({ status, body }) => ({
      status,
      code: body.error.code,
      message: body.error.message,
      hasRequestId: typeof body.error.requestId === 'string',
    }));
    expect(normalized[0]).toEqual({
      status: 401,
      code: 'INVALID_STORE_KEY',
      message: 'The store key is not valid.',
      hasRequestId: true,
    });
    expect(normalized[1]).toEqual(normalized[0]);
    expect(normalized[2]).toEqual(normalized[0]);
  });

  it('ignores malformed Authorization on a global-open route and does not log its token or store slug', async () => {
    logChunks.length = 0;
    const requestId = `global-auth-${randomBytes(6).toString('hex')}`;
    const malformedToken = 'not-a-valid-jwt-secret-value';
    const response = await request(app.getHttpServer())
      .post('/v1/staff/auth/login')
      .set('X-Request-Id', requestId)
      .set('Authorization', `Bearer ${malformedToken}`)
      .send({});
    const lines = logChunks.flatMap((chunk) => chunk.split('\n')).filter(Boolean);
    expect(
      lines.some((line) => line.includes(requestId)),
      'Expected log capture to include this request ID',
    ).toBe(true);
    expect(lines.join('\n')).not.toContain(malformedToken);
    expect(lines.join('\n')).not.toContain(store.slug);
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    const withoutAuth = await request(app.getHttpServer()).post('/v1/staff/auth/login').send({});
    expect(response.status).toBe(withoutAuth.status);
    expect({ ...response.body, error: { ...response.body.error, requestId: '<ignored>' } }).toEqual(
      { ...withoutAuth.body, error: { ...withoutAuth.body.error, requestId: '<ignored>' } },
    );
  });

  it('ignores malformed Authorization with a well-formed unknown staff login credential', async () => {
    const body = {
      email: `unknown-${randomBytes(5).toString('hex')}@example.test`,
      password: 'Correctly-Formed-Passphrase-773!',
    };
    const baseline = await request(app.getHttpServer()).post('/v1/staff/auth/login').send(body);
    const withMalformedAuth = await request(app.getHttpServer())
      .post('/v1/staff/auth/login')
      .set('Authorization', 'Bearer malformed.token')
      .send(body);
    expect(baseline.status).toBe(401);
    expect(baseline.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(withMalformedAuth.status).toBe(baseline.status);
    expect({
      ...withMalformedAuth.body,
      error: { ...withMalformedAuth.body.error, requestId: '<ignored>' },
    }).toEqual({ ...baseline.body, error: { ...baseline.body.error, requestId: '<ignored>' } });
  });

  it('returns the same customer login error for unknown email and wrong password', async () => {
    const password = 'Known-Customer-Password-837!';
    const email = `known-${randomBytes(5).toString('hex')}@example.test`;
    const registered = await request(app.getHttpServer())
      .post('/v1/customer/auth/register')
      .set('X-Store-Key', store.key)
      .send({ email, password, name: 'Known Customer' });
    expect(registered.status).toBe(201);
    const unknownEmail = await request(app.getHttpServer())
      .post('/v1/customer/auth/login')
      .set('X-Store-Key', store.key)
      .send({ email: `unknown-${randomBytes(5).toString('hex')}@example.test`, password });
    const wrongPassword = await request(app.getHttpServer())
      .post('/v1/customer/auth/login')
      .set('X-Store-Key', store.key)
      .send({ email, password: 'Different-Customer-Password-284!' });
    expect(unknownEmail.status).toBe(401);
    expect(unknownEmail.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(wrongPassword.status).toBe(unknownEmail.status);
    expect({
      ...wrongPassword.body,
      error: { ...wrongPassword.body.error, requestId: '<ignored>' },
    }).toEqual({
      ...unknownEmail.body,
      error: { ...unknownEmail.body.error, requestId: '<ignored>' },
    });
    await prisma.customerSession.deleteMany({ where: { customerId: registered.body.customer.id } });
    await prisma.customer.delete({ where: { id: registered.body.customer.id } });
  });
});
