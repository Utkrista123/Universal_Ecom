import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import type { PrismaService } from '../../src/infra/database/prisma.service.js';
import { PasswordService } from '../../src/common/auth/password.service.js';
import { AccessTokenService } from '../../src/common/auth/access-token.service.js';
import { hashRefreshToken } from '../../src/common/auth/refresh-token.js';
import { AppConfigService } from '../../src/config/config.service.js';
import {
  cleanupCustomerRouteSetup,
  snapshotStoreCustomers,
} from '../support/customer-route-fixtures.js';
import {
  CUSTOMER_ROUTE_PASSWORD,
  createCustomerRouteSetup,
} from '../support/customer-route-fixtures.js';

const protectedRoutes = [
  'POST /v1/customer/auth/logout-all',
  'POST /v1/customer/auth/change-password',
  'GET /v1/customer/me',
  'PATCH /v1/customer/me',
] as const;

function bearerRequest(
  app: NestExpressApplication,
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  key?: string,
  token?: string,
  body?: Record<string, unknown>,
) {
  const client = request(app.getHttpServer());
  const test =
    method === 'GET'
      ? client.get(path)
      : method === 'POST'
        ? client.post(path)
        : client.patch(path);
  if (key) test.set('X-Store-Key', key);
  if (token) test.set('Authorization', `Bearer ${token}`);
  if (body) test.send(body);
  return test;
}

function routeParts(route: string): { method: 'GET' | 'POST' | 'PATCH'; path: string } {
  const [method, path] = route.split(' ') as ['GET' | 'POST' | 'PATCH', string];
  return { method, path };
}

describe('customer credential store crossing', () => {
  vi.setConfig({ testTimeout: 30_000 });
  let alternatePasswordHash: Promise<string> | undefined;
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
    app = await createTestApp();
    prisma = app.get((await import('../../src/infra/database/prisma.service.js')).PrismaService);
  });

  afterAll(async () => {
    const { closeTestApp } = await import('../support/create-test-app.js');
    await closeTestApp(app);
    for (const [key, value] of oldEnvironment) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it.each(
    protectedRoutes.flatMap(
      (route) =>
        [
          [route, 'token A + key B', 'B', 'A'],
          [route, 'token B + key A', 'A', 'B'],
          [route, 'token A without key', undefined, 'A'],
          [route, 'key A without token', 'A', undefined],
        ] as const,
    ),
  )('%s rejects %s without changing either store', async (route, caseName, keySide, tokenSide) => {
    const setup = await createCustomerRouteSetup(app, prisma);
    try {
      const beforeA = await snapshotStoreCustomers(prisma, setup.storeA.id);
      const beforeB = await snapshotStoreCustomers(prisma, setup.storeB.id);
      const { method, path } = routeParts(route);
      const keyStore = keySide === 'A' ? setup.storeA : keySide === 'B' ? setup.storeB : undefined;
      const tokenStore =
        tokenSide === 'A' ? setup.storeA : tokenSide === 'B' ? setup.storeB : undefined;
      const response = await bearerRequest(
        app,
        method,
        path,
        keyStore?.key,
        tokenStore?.accessToken,
        method === 'PATCH'
          ? { name: 'Unauthorised change' }
          : method === 'POST' && path.endsWith('change-password')
            ? {
                currentPassword: CUSTOMER_ROUTE_PASSWORD,
                newPassword: 'Another-Valid-Password-928!',
              }
            : undefined,
      );
      const expectedCode = caseName.includes('without key')
        ? 'STORE_KEY_REQUIRED'
        : caseName.includes('without token')
          ? 'AUTH_REQUIRED'
          : 'INVALID_ACCESS_TOKEN';
      expect(response.status).toBe(401);
      expect(response.body.error).toMatchObject({
        code: expectedCode,
        message: expect.any(String),
        requestId: expect.any(String),
      });
      expect(await snapshotStoreCustomers(prisma, setup.storeA.id)).toEqual(beforeA);
      expect(await snapshotStoreCustomers(prisma, setup.storeB.id)).toEqual(beforeB);
    } finally {
      await cleanupCustomerRouteSetup(prisma, setup);
    }
  });

  it('rejects a Store B email and password under Store A key without incrementing Store B failures', async () => {
    const setup = await createCustomerRouteSetup(app, prisma);
    try {
      const beforeA = await snapshotStoreCustomers(prisma, setup.storeA.id);
      const beforeB = await snapshotStoreCustomers(prisma, setup.storeB.id);
      const response = await request(app.getHttpServer())
        .post('/v1/customer/auth/login')
        .set('X-Store-Key', setup.storeA.key)
        .send({ email: setup.storeB.email, password: CUSTOMER_ROUTE_PASSWORD })
        .expect(401);
      expect(response.body.error.code).toBe('INVALID_CREDENTIALS');
      expect(await snapshotStoreCustomers(prisma, setup.storeA.id)).toEqual(beforeA);
      expect(await snapshotStoreCustomers(prisma, setup.storeB.id)).toEqual(beforeB);
    } finally {
      await cleanupCustomerRouteSetup(prisma, setup);
    }
  });

  it.each([
    ['A key accepts A password', 'A', CUSTOMER_ROUTE_PASSWORD, 200],
    ['B key accepts B password', 'B', 'Different-Isolation-Password-928!', 200],
    ['A key rejects B password', 'A', 'Different-Isolation-Password-928!', 401],
    ['B key rejects A password', 'B', CUSTOMER_ROUTE_PASSWORD, 401],
  ] as const)(
    '%s when the email exists in both stores',
    async (_case, keySide, password, status) => {
      const setup = await createCustomerRouteSetup(app, prisma);
      try {
        alternatePasswordHash ??= app
          .get(PasswordService)
          .hash('Different-Isolation-Password-928!');
        const passwordBHash = await alternatePasswordHash;
        await prisma.customer.update({
          where: { id: setup.storeB.customerId },
          data: { email: setup.storeA.email, passwordHash: passwordBHash },
        });
        const beforeA = await snapshotStoreCustomers(prisma, setup.storeA.id);
        const beforeB = await snapshotStoreCustomers(prisma, setup.storeB.id);
        const store = keySide === 'A' ? setup.storeA : setup.storeB;
        const other = keySide === 'A' ? setup.storeB : setup.storeA;
        const beforeOther = keySide === 'A' ? beforeB : beforeA;
        const response = await request(app.getHttpServer())
          .post('/v1/customer/auth/login')
          .set('X-Store-Key', store.key)
          .send({ email: setup.storeA.email, password });
        expect(response.status).toBe(status);
        if (status === 200) expect(response.body.customer.id).toBe(store.customerId);
        else expect(response.body.error.code).toBe('INVALID_CREDENTIALS');
        expect(await snapshotStoreCustomers(prisma, other.id)).toEqual(beforeOther);
        const afterTarget = await snapshotStoreCustomers(prisma, store.id);
        const targetBefore = keySide === 'A' ? beforeA : beforeB;
        expect(afterTarget).not.toEqual(targetBefore);
      } finally {
        await cleanupCustomerRouteSetup(prisma, setup);
      }
    },
  );

  it('rejects Store B refresh under key A without consuming it, then rotates it under key B', async () => {
    const setup = await createCustomerRouteSetup(app, prisma);
    try {
      const beforeB = await snapshotStoreCustomers(prisma, setup.storeB.id);
      const beforeA = await snapshotStoreCustomers(prisma, setup.storeA.id);
      const rejected = await request(app.getHttpServer())
        .post('/v1/customer/auth/refresh')
        .set('X-Store-Key', setup.storeA.key)
        .send({ refreshToken: setup.storeB.refreshToken })
        .expect(401);
      expect(rejected.body.error.code).toBe('INVALID_REFRESH_TOKEN');
      expect(await snapshotStoreCustomers(prisma, setup.storeB.id)).toEqual(beforeB);
      expect(await snapshotStoreCustomers(prisma, setup.storeA.id)).toEqual(beforeA);
      const rotated = await request(app.getHttpServer())
        .post('/v1/customer/auth/refresh')
        .set('X-Store-Key', setup.storeB.key)
        .send({ refreshToken: setup.storeB.refreshToken })
        .expect(200);
      expect(rotated.body.customer.id).toBe(setup.storeB.customerId);
      expect(await snapshotStoreCustomers(prisma, setup.storeB.id)).not.toEqual(beforeB);
    } finally {
      await cleanupCustomerRouteSetup(prisma, setup);
    }
  });

  it('does not revoke Store B when its refresh token is logged out under key A', async () => {
    const setup = await createCustomerRouteSetup(app, prisma);
    try {
      const config = app.get(AppConfigService).settings;
      const beforeB = await snapshotStoreCustomers(prisma, setup.storeB.id);
      const beforeA = await snapshotStoreCustomers(prisma, setup.storeA.id);
      await request(app.getHttpServer())
        .post('/v1/customer/auth/logout')
        .set('X-Store-Key', setup.storeA.key)
        .send({ refreshToken: setup.storeB.refreshToken })
        .expect(204);
      expect(await snapshotStoreCustomers(prisma, setup.storeB.id)).toEqual(beforeB);
      expect(await snapshotStoreCustomers(prisma, setup.storeA.id)).toEqual(beforeA);
      const stillWorks = await request(app.getHttpServer())
        .post('/v1/customer/auth/refresh')
        .set('X-Store-Key', setup.storeB.key)
        .send({ refreshToken: setup.storeB.refreshToken })
        .expect(200);
      expect(stillWorks.body.customer.id).toBe(setup.storeB.customerId);
      const tokenHash = hashRefreshToken(setup.storeB.refreshToken, config.REFRESH_TOKEN_PEPPER);
      expect(await prisma.customerSession.findUnique({ where: { tokenHash } })).toMatchObject({
        revokedAt: null,
      });
    } finally {
      await cleanupCustomerRouteSetup(prisma, setup);
    }
  });

  it.each(['customerId', 'email'] as const)(
    'rejects Store B %s in an A password-change body',
    async (field) => {
      const setup = await createCustomerRouteSetup(app, prisma);
      try {
        const beforeB = await snapshotStoreCustomers(prisma, setup.storeB.id);
        const beforeA = await snapshotStoreCustomers(prisma, setup.storeA.id);
        const response = await request(app.getHttpServer())
          .post('/v1/customer/auth/change-password')
          .set('X-Store-Key', setup.storeA.key)
          .set('Authorization', `Bearer ${setup.storeA.accessToken}`)
          .send({
            currentPassword: CUSTOMER_ROUTE_PASSWORD,
            newPassword: 'New-Valid-Password-928!',
            [field]: field === 'customerId' ? setup.storeB.customerId : setup.storeB.email,
          })
          .expect(400);
        expect(response.body.error.code).toBe('VALIDATION_ERROR');
        expect(await snapshotStoreCustomers(prisma, setup.storeB.id)).toEqual(beforeB);
        expect(await snapshotStoreCustomers(prisma, setup.storeA.id)).toEqual(beforeA);
      } finally {
        await cleanupCustomerRouteSetup(prisma, setup);
      }
    },
  );

  it('rejects Store B customerId in a Store A profile patch', async () => {
    const setup = await createCustomerRouteSetup(app, prisma);
    try {
      const beforeB = await snapshotStoreCustomers(prisma, setup.storeB.id);
      const beforeA = await snapshotStoreCustomers(prisma, setup.storeA.id);
      const response = await request(app.getHttpServer())
        .patch('/v1/customer/me')
        .set('X-Store-Key', setup.storeA.key)
        .set('Authorization', `Bearer ${setup.storeA.accessToken}`)
        .send({ name: 'Should not apply', customerId: setup.storeB.customerId })
        .expect(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(await snapshotStoreCustomers(prisma, setup.storeB.id)).toEqual(beforeB);
      expect(await snapshotStoreCustomers(prisma, setup.storeA.id)).toEqual(beforeA);
    } finally {
      await cleanupCustomerRouteSetup(prisma, setup);
    }
  });

  it('rejects an A token whose session id belongs to Store B', async () => {
    const setup = await createCustomerRouteSetup(app, prisma);
    try {
      const beforeA = await snapshotStoreCustomers(prisma, setup.storeA.id);
      const beforeB = await snapshotStoreCustomers(prisma, setup.storeB.id);
      const forged = await app.get(AccessTokenService).signCustomerAccessToken({
        customerId: setup.storeA.customerId,
        sessionId: setup.storeB.sessionId,
        storeId: setup.storeA.id,
      });
      const response = await request(app.getHttpServer())
        .get('/v1/customer/me')
        .set('X-Store-Key', setup.storeA.key)
        .set('Authorization', `Bearer ${forged.token}`)
        .expect(401);
      expect(response.body.error.code).toBe('INVALID_ACCESS_TOKEN');
      expect(await snapshotStoreCustomers(prisma, setup.storeA.id)).toEqual(beforeA);
      expect(await snapshotStoreCustomers(prisma, setup.storeB.id)).toEqual(beforeB);
    } finally {
      await cleanupCustomerRouteSetup(prisma, setup);
    }
  });
});
