import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { SignJWT } from 'jose';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ROUTE_GROUPS, type Group } from './auth-expectations.js';

type Audience = 'customer' | 'staff';
type RouteTarget = 'customer' | 'staff' | 'platform';
type InvalidVariant =
  | 'alg none'
  | 'wrong signing secret'
  | 'wrong audience'
  | 'expired'
  | 'expired + wrong signing secret'
  | 'tampered payload'
  | 'missing required claim'
  | 'unknown claim'
  | 'nonexistent session id'
  | 'customer B session id'
  | 'wrong issuer'
  | 'future nbf'
  | 'HS512'
  | 'RS256'
  | 'truncated token'
  | 'garbage token'
  | 'empty Bearer'
  | 'duplicate Authorization headers';

const TOKEN_CASES: Array<{
  audience: Audience;
  route: RouteTarget;
  variant: InvalidVariant;
  code: string;
}> = [
  ...(
    [
      ['alg none', 'INVALID_ACCESS_TOKEN'],
      ['wrong signing secret', 'INVALID_ACCESS_TOKEN'],
      ['wrong audience', 'INVALID_ACCESS_TOKEN'],
      ['expired', 'ACCESS_TOKEN_EXPIRED'],
      ['expired + wrong signing secret', 'INVALID_ACCESS_TOKEN'],
      ['tampered payload', 'INVALID_ACCESS_TOKEN'],
      ['missing required claim', 'INVALID_ACCESS_TOKEN'],
      ['unknown claim', 'INVALID_ACCESS_TOKEN'],
      ['nonexistent session id', 'INVALID_ACCESS_TOKEN'],
      ['customer B session id', 'INVALID_ACCESS_TOKEN'],
      ['wrong issuer', 'INVALID_ACCESS_TOKEN'],
      ['future nbf', 'INVALID_ACCESS_TOKEN'],
      ['HS512', 'INVALID_ACCESS_TOKEN'],
      ['RS256', 'INVALID_ACCESS_TOKEN'],
      ['truncated token', 'INVALID_ACCESS_TOKEN'],
      ['garbage token', 'INVALID_ACCESS_TOKEN'],
      ['empty Bearer', 'INVALID_ACCESS_TOKEN'],
      ['duplicate Authorization headers', 'INVALID_ACCESS_TOKEN'],
    ] as const
  ).flatMap(([variant, code]) => [
    { audience: 'customer' as const, route: 'customer' as const, variant, code },
    { audience: 'staff' as const, route: 'staff' as const, variant, code },
    { audience: 'staff' as const, route: 'platform' as const, variant, code },
  ]),
];

const SHARED_ERROR_SHAPE = {
  error: {
    code: expect.any(String),
    message: expect.any(String),
    requestId: expect.any(String),
  },
};

describe('forged and malformed access tokens', () => {
  vi.setConfig({ testTimeout: 30_000 });
  let app: NestExpressApplication;
  let fixture: Awaited<ReturnType<(typeof import('./matrix-fixtures.js'))['buildMatrixFixtures']>>;
  let prisma: InstanceType<
    (typeof import('../../src/infra/database/prisma.service.js'))['PrismaService']
  >;
  let tokenService: InstanceType<
    (typeof import('../../src/common/auth/access-token.service.js'))['AccessTokenService']
  >;
  let customerSecret: string;
  let staffSecret: string;
  let closeTestApp: typeof import('../support/create-test-app.js').closeTestApp;
  const previousEnv = new Map<string, string | undefined>();

  beforeAll(async () => {
    for (const [name, value] of Object.entries({
      STAFF_AUTH_RATE_LIMIT_MAX: '1000',
      STAFF_AUTH_RATE_LIMIT_TTL_SECONDS: '60',
      PLATFORM_READ_RATE_LIMIT_MAX: '1000',
      PLATFORM_WRITE_RATE_LIMIT_MAX: '1000',
      PLATFORM_RATE_LIMIT_TTL_SECONDS: '60',
      AUTH_RATE_LIMIT_MAX: '10000',
      AUTH_RATE_LIMIT_TTL_SECONDS: '60',
      RATE_LIMIT_MAX: '10000',
    })) {
      previousEnv.set(name, process.env[name]);
      process.env[name] = value;
    }
    const support = await import('../support/create-test-app.js');
    closeTestApp = support.closeTestApp;
    app = await support.createTestApp();
    const { PrismaService } = await import('../../src/infra/database/prisma.service.js');
    const { AccessTokenService } = await import('../../src/common/auth/access-token.service.js');
    const { AppConfigService } = await import('../../src/config/config.service.js');
    const { buildMatrixFixtures } = await import('./matrix-fixtures.js');
    prisma = app.get(PrismaService);
    tokenService = app.get(AccessTokenService);
    const settings = app.get(AppConfigService).settings;
    customerSecret = settings.JWT_ACCESS_SECRET_CUSTOMER;
    staffSecret = settings.JWT_ACCESS_SECRET_STAFF;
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

  const routeFor = (group: Group): string => {
    const route = Object.entries(ROUTE_GROUPS).find(
      ([key, value]) => key.startsWith('GET ') && value === group,
    )?.[0];
    if (!route) throw new Error(`No GET route declared for expectation group ${group}`);
    return route.slice(4);
  };
  // Keep principal assertions on the profile response. The group also contains
  // order-list routes, whose response intentionally has no top-level customer id.
  const customerRoute = '/v1/customer/me';
  const staffRoute = routeFor('staff-any-store');
  const platformRoute = routeFor('platform');

  it.each(TOKEN_CASES)(
    '$audience | $variant | $route route',
    async ({ audience, route, variant, code }) => {
      const token = await makeVariant(audience, variant);
      const response =
        variant === 'empty Bearer'
          ? await sendAudienceRequestWithHeader(audience, 'Bearer', route)
          : variant === 'duplicate Authorization headers'
            ? await sendAudienceRequestWithHeader(
                audience,
                [`Bearer ${token}`, `Bearer ${token}`],
                route,
              )
            : await sendAudienceRequest(audience, token, 'Bearer', route);
      expectRejection(response, code);
    },
  );

  it.each(['customer' as const, 'staff' as const])(
    '%s | future iat retains the live principal',
    async (audience) => {
      const payload = basePayload(audience);
      const now = Math.floor(Date.now() / 1000);
      payload.iat = now + 120;
      payload.exp = now + 900;
      const token = await signPayload(audience, payload);
      const response = await sendAudienceRequest(audience, token);
      expect(response.status).toBe(200);
      await expectPrincipal(audience, response.body);
    },
  );

  it.each(['customer' as const, 'staff' as const])(
    '%s | unexpected kid is ignored and preserves the live principal',
    async (audience) => {
      const token = await signPayload(audience, basePayload(audience), {
        kid: `unknown-${randomUUID()}`,
      });
      const response = await sendAudienceRequest(audience, token);
      expect(response.status).toBe(200);
      await expectPrincipal(audience, response.body);
    },
  );

  it.each(['customer' as const, 'staff' as const])(
    '%s | lowercase bearer scheme retains the live principal',
    async (audience) => {
      const token = fixture.tokens[audience === 'customer' ? 'customerA' : 'staffOwnerA']!;
      const response = await sendAudienceRequest(audience, token, 'bearer');
      expect(response.status).toBe(200);
      await expectPrincipal(audience, response.body);
    },
  );

  it('rejects an unknown customer store selector without changing the key-resolved store', async () => {
    const storeB = await prisma.store.findUniqueOrThrow({
      where: { id: fixture.ids.stores[1]! },
      select: { slug: true },
    });
    const payload = basePayload('customer');
    payload.requestedStoreId = fixture.ids.stores[1];
    const token = await signPayload('customer', payload);
    const response = await request(app.getHttpServer())
      .get(customerRoute)
      .set('X-Store-Key', fixture.keys.own!)
      .set('Authorization', `Bearer ${token}`);
    expectRejection(response, 'INVALID_ACCESS_TOKEN');
    expect(JSON.stringify(response.body)).not.toContain(storeB.slug);
    expect(JSON.stringify(response.body)).not.toContain(fixture.ids.stores[1]);
  });

  it('rejects a validly signed Store B claim under the Store A key without resolving Store B', async () => {
    const storeB = await prisma.store.findUniqueOrThrow({
      where: { id: fixture.ids.stores[1]! },
      select: { slug: true },
    });
    const payload = basePayload('customer');
    payload.storeId = fixture.ids.stores[1];
    const token = await signPayload('customer', payload);
    const response = await request(app.getHttpServer())
      .get(customerRoute)
      .set('X-Store-Key', fixture.keys.own!)
      .set('Authorization', `Bearer ${token}`);
    expectRejection(response, 'INVALID_ACCESS_TOKEN');
    expect(JSON.stringify(response.body)).not.toContain(storeB.slug);
  });

  it('rejects a non-platform owner token on a platform route', async () => {
    const response = await request(app.getHttpServer())
      .get(platformRoute)
      .set('Authorization', `Bearer ${fixture.tokens.staffOwnerA}`);
    expectRejection(response, 'FORBIDDEN', 403);
  });

  it('rejects platform:true claims when the live user is a non-platform owner', async () => {
    const owner = decodeToken(fixture.tokens.staffOwnerA!);
    const token = await tokenService.signStaffAccessToken({
      userId: fixture.ids.staffOwner,
      sessionId: String(owner.sid),
      storeId: fixture.ids.stores[0]!,
      role: null,
      platform: true,
    });
    const response = await request(app.getHttpServer())
      .get(platformRoute)
      .set('Authorization', `Bearer ${token.token}`);
    expectRejection(response, 'FORBIDDEN', 403);
  });

  it('uses the live platform flag when a platform user token claims platform:false', async () => {
    const platform = decodeToken(fixture.tokens.platformNull!);
    const token = await tokenService.signStaffAccessToken({
      userId: fixture.ids.platformNull,
      sessionId: String(platform.sid),
      storeId: null,
      role: null,
      platform: false,
    });
    const response = await request(app.getHttpServer())
      .get(platformRoute)
      .set('Authorization', `Bearer ${token.token}`);
    expect(response.status).toBe(200);
    expect(response.body.items).toBeInstanceOf(Array);
    const principal = await request(app.getHttpServer())
      .get(staffRoute)
      .set('Authorization', `Bearer ${token.token}`);
    expect(principal.status).toBe(200);
    expect(principal.body.user.id).toBe(fixture.ids.platformNull);
    expect(principal.body.activeStore).toBeNull();
    expect(principal.body.role).toBeNull();
  });

  it('rejects a staff-audience token on the customer route', async () => {
    const customer = decodeToken(fixture.tokens.customerA!);
    const token = await tokenService.signStaffAccessToken({
      userId: fixture.ids.customers[0]!,
      sessionId: String(customer.sid),
      storeId: fixture.ids.stores[0]!,
      role: 'OWNER',
      platform: false,
    });
    const response = await request(app.getHttpServer())
      .get(customerRoute)
      .set('X-Store-Key', fixture.keys.own!)
      .set('Authorization', `Bearer ${token.token}`);
    expectRejection(response, 'INVALID_ACCESS_TOKEN');
  });

  async function sendAudienceRequest(
    audience: Audience,
    token: string,
    scheme = 'Bearer',
    route: RouteTarget = audience,
  ) {
    const path =
      route === 'customer' ? customerRoute : route === 'platform' ? platformRoute : staffRoute;
    const requestBuilder = request(app.getHttpServer()).get(path);
    if (audience === 'customer') requestBuilder.set('X-Store-Key', fixture.keys.own!);
    return requestBuilder.set('Authorization', `${scheme} ${token}`);
  }

  async function sendAudienceRequestWithHeader(
    audience: Audience,
    header: string | string[],
    route: RouteTarget = audience,
  ) {
    const path =
      route === 'customer' ? customerRoute : route === 'platform' ? platformRoute : staffRoute;
    const requestBuilder = request(app.getHttpServer()).get(path);
    if (audience === 'customer') requestBuilder.set('X-Store-Key', fixture.keys.own!);
    if (Array.isArray(header))
      requestBuilder.set({ Authorization: header } as unknown as Record<string, string>);
    else requestBuilder.set('Authorization', header);
    return requestBuilder;
  }

  function expectRejection(
    response: { status: number; body: unknown },
    code: string,
    status = 401,
  ) {
    expect(response.status).toBe(status);
    expect(response.body).toEqual({
      error: {
        code,
        message: expect.any(String),
        requestId: expect.any(String),
      },
    });
    expect(response.body).toMatchObject(SHARED_ERROR_SHAPE);
  }

  async function expectPrincipal(audience: Audience, body: Record<string, unknown>) {
    if (audience === 'customer') {
      expect(body.id).toBe(fixture.ids.customers[0]);
      return;
    }
    expect(body.user).toMatchObject({ id: fixture.ids.staffOwner });
    expect(body.activeStore).toMatchObject({ id: fixture.ids.stores[0] });
    expect(body.role).toBe('OWNER');
  }

  function basePayload(audience: Audience): Record<string, unknown> {
    return decodeToken(fixture.tokens[audience === 'customer' ? 'customerA' : 'staffOwnerA']!);
  }

  function decodeToken(token: string): Record<string, unknown> {
    const payload = token.split('.')[1];
    if (!payload) throw new Error('Expected a JWT payload segment.');
    return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >;
  }

  async function signPayload(
    audience: Audience,
    payload: Record<string, unknown>,
    header: { alg?: string; kid?: string } = {},
    secret = audience === 'customer' ? customerSecret : staffSecret,
  ) {
    return new SignJWT(payload)
      .setProtectedHeader({
        alg: header.alg ?? 'HS256',
        typ: 'JWT',
        ...(header.kid ? { kid: header.kid } : {}),
      })
      .sign(new TextEncoder().encode(secret));
  }

  async function makeVariant(audience: Audience, variant: InvalidVariant): Promise<string> {
    const original = fixture.tokens[audience === 'customer' ? 'customerA' : 'staffOwnerA']!;
    const payload = basePayload(audience);
    const secret = audience === 'customer' ? customerSecret : staffSecret;
    const now = Math.floor(Date.now() / 1000);
    switch (variant) {
      case 'alg none': {
        const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString(
          'base64url',
        );
        const encodedPayload = Buffer.from(JSON.stringify(payload)).toString('base64url');
        return `${header}.${encodedPayload}.AA`;
      }
      case 'wrong signing secret':
        return signPayload(audience, payload, {}, `${secret}-wrong-${randomUUID()}`);
      case 'wrong audience':
        payload.aud = audience === 'customer' ? 'staff' : 'customer';
        return signPayload(audience, payload);
      case 'expired':
        payload.iat = now - 120;
        payload.exp = now - 60;
        return signPayload(audience, payload);
      case 'expired + wrong signing secret':
        payload.iat = now - 120;
        payload.exp = now - 60;
        return signPayload(audience, payload, {}, `${secret}-wrong-${randomUUID()}`);
      case 'tampered payload': {
        const [header, encodedPayload, signature] = original.split('.');
        if (!header || !encodedPayload || !signature) throw new Error('Expected a three-part JWT.');
        payload.sub = randomUUID();
        return `${header}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.${signature}`;
      }
      case 'missing required claim':
        delete payload.sid;
        return signPayload(audience, payload);
      case 'unknown claim':
        payload.requestedStoreId = fixture.ids.stores[1];
        return signPayload(audience, payload);
      case 'nonexistent session id':
        payload.sid = randomUUID();
        return signPayload(audience, payload);
      case 'customer B session id':
        payload.sid = decodeToken(fixture.tokens.customerB!).sid;
        return signPayload(audience, payload);
      case 'wrong issuer':
        payload.iss = 'wrong-issuer';
        return signPayload(audience, payload);
      case 'future nbf':
        payload.iat = now;
        payload.exp = now + 900;
        payload.nbf = now + 120;
        return signPayload(audience, payload);
      case 'HS512':
        return signPayload(audience, payload, { alg: 'HS512' });
      case 'RS256': {
        const [_, encodedPayload, signature] = original.split('.');
        if (!encodedPayload || !signature) throw new Error('Expected a three-part JWT.');
        const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString(
          'base64url',
        );
        return `${header}.${encodedPayload}.${signature}`;
      }
      case 'truncated token':
        return original.slice(0, -8);
      case 'garbage token':
        return 'not.a.jwt';
      case 'empty Bearer':
      case 'duplicate Authorization headers':
        return original;
    }
  }
});
