import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import type { PrismaService } from '../../src/infra/database/prisma.service.js';
import { AppConfigService } from '../../src/config/config.service.js';
import { hashRefreshToken } from '../../src/common/auth/refresh-token.js';
import { SessionService } from '../../src/modules/customer-auth/session.service.js';
import {
  cleanupCustomerRouteSetup,
  snapshotStoreCustomers,
} from '../support/customer-route-fixtures.js';
import { createCustomerRouteSetup } from '../support/customer-route-fixtures.js';
import {
  replaceCustomerAuthGuard,
  type CustomerAuthMutation,
} from '../support/customer-auth-mutants.js';

type TestAppFactory = (options?: {
  globalGuardsTransform?: NonNullable<
    import('../support/create-test-app.js').CreateTestAppOptions['globalGuardsTransform']
  >;
  overrides?: Array<{ token: typeof SessionService; value: unknown }>;
}) => Promise<NestExpressApplication>;

describe('customer authentication guard and session mutations', () => {
  let createTestApp: TestAppFactory;
  let closeTestApp: (app: NestExpressApplication | undefined) => Promise<void>;
  let realApp: NestExpressApplication;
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
    const appSupport = await import('../support/create-test-app.js');
    createTestApp = appSupport.createTestApp as TestAppFactory;
    closeTestApp = appSupport.closeTestApp;
    realApp = await createTestApp();
    prisma = realApp.get(
      (await import('../../src/infra/database/prisma.service.js')).PrismaService,
    );
  });

  afterAll(async () => {
    await closeTestApp(realApp);
    for (const [key, value] of oldEnvironment) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  async function mutantApp(mutation: CustomerAuthMutation): Promise<NestExpressApplication> {
    return createTestApp({
      globalGuardsTransform: (guards, module) => replaceCustomerAuthGuard(guards, module, mutation),
    });
  }

  it('M1 detects a guard that skips the token storeId check', async () => {
    const realSetup = await createCustomerRouteSetup(realApp, prisma);
    try {
      const beforeA = await snapshotStoreCustomers(prisma, realSetup.storeA.id);
      const beforeB = await snapshotStoreCustomers(prisma, realSetup.storeB.id);
      const real = await request(realApp.getHttpServer())
        .post('/v1/customer/auth/logout-all')
        .set('X-Store-Key', realSetup.storeB.key)
        .set('Authorization', `Bearer ${realSetup.storeA.accessToken}`)
        .expect(401);
      expect(real.body.error.code).toBe('INVALID_ACCESS_TOKEN');
      expect(await snapshotStoreCustomers(prisma, realSetup.storeA.id)).toEqual(beforeA);
      expect(await snapshotStoreCustomers(prisma, realSetup.storeB.id)).toEqual(beforeB);
    } finally {
      await cleanupCustomerRouteSetup(prisma, realSetup);
    }

    const brokenApp = await mutantApp('skipStoreClaim');
    const brokenPrisma = brokenApp.get(
      (await import('../../src/infra/database/prisma.service.js')).PrismaService,
    );
    const setup = await createCustomerRouteSetup(brokenApp, brokenPrisma);
    try {
      const response = await request(brokenApp.getHttpServer())
        .post('/v1/customer/auth/logout-all')
        .set('X-Store-Key', setup.storeB.key)
        .set('Authorization', `Bearer ${setup.storeA.accessToken}`);
      expect(response.status).toBe(204);
      expect(() => expect(response.body.error?.code).toBe('INVALID_ACCESS_TOKEN')).toThrow();
    } finally {
      await cleanupCustomerRouteSetup(brokenPrisma, setup);
      await closeTestApp(brokenApp);
    }
  });

  it('M2 detects a guard that accepts a revoked session', async () => {
    const realSetup = await createCustomerRouteSetup(realApp, prisma);
    try {
      await prisma.customerSession.update({
        where: { id: realSetup.storeA.sessionId },
        data: { revokedAt: new Date() },
      });
      const real = await request(realApp.getHttpServer())
        .get('/v1/customer/me')
        .set('X-Store-Key', realSetup.storeA.key)
        .set('Authorization', `Bearer ${realSetup.storeA.accessToken}`)
        .expect(401);
      expect(real.body.error.code).toBe('INVALID_ACCESS_TOKEN');
    } finally {
      await cleanupCustomerRouteSetup(prisma, realSetup);
    }

    const brokenApp = await mutantApp('skipRevokedSession');
    const brokenPrisma = brokenApp.get(
      (await import('../../src/infra/database/prisma.service.js')).PrismaService,
    );
    const setup = await createCustomerRouteSetup(brokenApp, brokenPrisma);
    try {
      await brokenPrisma.customerSession.update({
        where: { id: setup.storeA.sessionId },
        data: { revokedAt: new Date() },
      });
      const response = await request(brokenApp.getHttpServer())
        .get('/v1/customer/me')
        .set('X-Store-Key', setup.storeA.key)
        .set('Authorization', `Bearer ${setup.storeA.accessToken}`);
      expect(response.status).toBe(200);
      expect(() => expect(response.status).toBe(401)).toThrow();
    } finally {
      await cleanupCustomerRouteSetup(brokenPrisma, setup);
      await closeTestApp(brokenApp);
    }
  });

  it('M3 detects an unscoped refresh-session lookup during logout', async () => {
    const realSetup = await createCustomerRouteSetup(realApp, prisma);
    try {
      const beforeA = await snapshotStoreCustomers(prisma, realSetup.storeA.id);
      const beforeB = await snapshotStoreCustomers(prisma, realSetup.storeB.id);
      await request(realApp.getHttpServer())
        .post('/v1/customer/auth/logout')
        .set('X-Store-Key', realSetup.storeA.key)
        .send({ refreshToken: realSetup.storeB.refreshToken })
        .expect(204);
      expect(await snapshotStoreCustomers(prisma, realSetup.storeB.id)).toEqual(beforeB);
      expect(await snapshotStoreCustomers(prisma, realSetup.storeA.id)).toEqual(beforeA);
      await request(realApp.getHttpServer())
        .post('/v1/customer/auth/refresh')
        .set('X-Store-Key', realSetup.storeB.key)
        .send({ refreshToken: realSetup.storeB.refreshToken })
        .expect(200);
    } finally {
      await cleanupCustomerRouteSetup(prisma, realSetup);
    }

    const brokenApp = await createTestApp({
      overrides: [
        {
          token: SessionService,
          value: {
            async revokeFamilyByToken(token: string) {
              const config = brokenApp.get(AppConfigService).settings;
              const brokenPrisma = brokenApp.get(
                (await import('../../src/infra/database/prisma.service.js')).PrismaService,
              );
              const tokenHash = hashRefreshToken(token, config.REFRESH_TOKEN_PEPPER);
              const session = await brokenPrisma.customerSession.findUnique({
                where: { tokenHash },
              });
              if (session)
                await brokenPrisma.customerSession.updateMany({
                  where: { familyId: session.familyId, revokedAt: null },
                  data: { revokedAt: new Date() },
                });
            },
          },
        },
      ],
    });
    const brokenPrisma = brokenApp.get(
      (await import('../../src/infra/database/prisma.service.js')).PrismaService,
    );
    const setup = await createCustomerRouteSetup(brokenApp, brokenPrisma);
    try {
      const beforeB = await snapshotStoreCustomers(brokenPrisma, setup.storeB.id);
      await request(brokenApp.getHttpServer())
        .post('/v1/customer/auth/logout')
        .set('X-Store-Key', setup.storeA.key)
        .send({ refreshToken: setup.storeB.refreshToken })
        .expect(204);
      const afterB = await snapshotStoreCustomers(brokenPrisma, setup.storeB.id);
      expect(afterB).not.toEqual(beforeB);
      expect(() => expect(afterB).toEqual(beforeB)).toThrow();
    } finally {
      await cleanupCustomerRouteSetup(brokenPrisma, setup);
      await closeTestApp(brokenApp);
    }
  });

  it('M4 detects a guard that trusts a customer id from a request header', async () => {
    const realSetup = await createCustomerRouteSetup(realApp, prisma);
    try {
      const altEmail = `other-${randomBytes(6).toString('hex')}@marker.test`;
      const altName = `Other-A-${randomBytes(6).toString('hex')}`;
      const passwordHash = await prisma.customer
        .findUniqueOrThrow({
          where: { id: realSetup.storeA.customerId },
          select: { passwordHash: true },
        })
        .then(({ passwordHash }) => passwordHash);
      const otherCustomer = await prisma.customer.create({
        data: { storeId: realSetup.storeA.id, email: altEmail, name: altName, passwordHash },
        select: { id: true },
      });
      const real = await request(realApp.getHttpServer())
        .get('/v1/customer/me')
        .set('X-Store-Key', realSetup.storeA.key)
        .set('Authorization', `Bearer ${realSetup.storeA.accessToken}`)
        .set('X-Customer-Id', otherCustomer.id)
        .expect(200);
      expect(real.body.id).toBe(realSetup.storeA.customerId);
    } finally {
      await cleanupCustomerRouteSetup(prisma, realSetup);
    }

    const brokenApp = await mutantApp('trustCustomerHeader');
    const brokenPrisma = brokenApp.get(
      (await import('../../src/infra/database/prisma.service.js')).PrismaService,
    );
    const setup = await createCustomerRouteSetup(brokenApp, brokenPrisma);
    try {
      const passwordHash = await brokenPrisma.customer
        .findUniqueOrThrow({
          where: { id: setup.storeA.customerId },
          select: { passwordHash: true },
        })
        .then(({ passwordHash }) => passwordHash);
      const target = await brokenPrisma.customer.create({
        data: {
          storeId: setup.storeA.id,
          email: `other-${randomBytes(6).toString('hex')}@marker.test`,
          name: `Other-A-${randomBytes(6).toString('hex')}`,
          passwordHash,
        },
        select: { id: true },
      });
      const response = await request(brokenApp.getHttpServer())
        .get('/v1/customer/me')
        .set('X-Store-Key', setup.storeA.key)
        .set('Authorization', `Bearer ${setup.storeA.accessToken}`)
        .set('X-Customer-Id', target.id);
      expect(response.status).toBe(200);
      expect(response.body.id).toBe(target.id);
      expect(() => expect(response.body.id).toBe(setup.storeA.customerId)).toThrow();
    } finally {
      await cleanupCustomerRouteSetup(brokenPrisma, setup);
      await closeTestApp(brokenApp);
    }
  });
});
