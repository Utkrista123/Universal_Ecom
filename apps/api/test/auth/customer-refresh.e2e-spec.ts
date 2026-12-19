import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { PrismaService } from '../../src/infra/database/prisma.service.js';
import { hashRefreshToken } from '../../src/common/auth/refresh-token.js';
import {
  cleanupAuthStores,
  createAuthStoreFixture,
  expectSharedError,
  meRequest,
  registerCustomer,
  uniqueEmail,
  type AuthStoreFixture,
} from './auth-fixtures.js';
import { startAuthTestApplication } from './auth-e2e-setup.js';

describe('customer refresh e2e', () => {
  vi.setConfig({ testTimeout: 20_000 });
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let close: (() => Promise<void>) | undefined;
  beforeAll(async () => {
    const started = await startAuthTestApplication();
    app = started.app;
    prisma = started.prisma;
    close = started.close;
  });
  afterAll(async () => {
    await close?.();
  });

  it('rotates a refresh token, rejects the old token, and accepts the new access token', async () => {
    const stores: AuthStoreFixture[] = [];
    try {
      const store = await createAuthStoreFixture(prisma);
      stores.push(store);
      const registered = await registerCustomer(app, store, { email: uniqueEmail() }).expect(201);
      const rotated = await request(app.getHttpServer())
        .post('/v1/customer/auth/refresh')
        .set('X-Store-Key', store.key)
        .send({ refreshToken: registered.body.refreshToken })
        .expect(200);
      expect(rotated.body.refreshToken !== registered.body.refreshToken).toBe(true);
      const old = await request(app.getHttpServer())
        .post('/v1/customer/auth/refresh')
        .set('X-Store-Key', store.key)
        .send({ refreshToken: registered.body.refreshToken })
        .expect(401);
      expectSharedError(old.body, 'INVALID_REFRESH_TOKEN', 'The refresh token is not valid.');
      await meRequest(app, store, rotated.body.accessToken).expect(200);
    } finally {
      await cleanupAuthStores(prisma, stores);
    }
  });

  it('allows exactly one of two parallel refreshes to win and keeps the winner usable', async () => {
    const stores: AuthStoreFixture[] = [];
    try {
      const store = await createAuthStoreFixture(prisma);
      stores.push(store);
      const registered = await registerCustomer(app, store, { email: uniqueEmail() }).expect(201);
      const refresh = () =>
        request(app.getHttpServer())
          .post('/v1/customer/auth/refresh')
          .set('X-Store-Key', store.key)
          .send({ refreshToken: registered.body.refreshToken })
          .then(
            (response) => response,
            (error: { response?: { status: number; body: unknown } }) => error.response,
          );
      const results = await Promise.all([refresh(), refresh()]);
      const successes = results.filter((result) => result?.status === 200);
      const failures = results.filter((result) => result?.status === 401);
      expect(successes).toHaveLength(1);
      expect(failures).toHaveLength(1);
      const winner = successes[0];
      if (!winner) throw new Error('Expected one successful refresh response.');
      await request(app.getHttpServer())
        .post('/v1/customer/auth/refresh')
        .set('X-Store-Key', store.key)
        .send({ refreshToken: winner.body.refreshToken })
        .expect(200);
    } finally {
      await cleanupAuthStores(prisma, stores);
    }
  });

  it('does not revoke a family when an old token is reused inside the grace window', async () => {
    const stores: AuthStoreFixture[] = [];
    try {
      const store = await createAuthStoreFixture(prisma);
      stores.push(store);
      const registered = await registerCustomer(app, store, { email: uniqueEmail() }).expect(201);
      const newest = await request(app.getHttpServer())
        .post('/v1/customer/auth/refresh')
        .set('X-Store-Key', store.key)
        .send({ refreshToken: registered.body.refreshToken })
        .expect(200);
      await request(app.getHttpServer())
        .post('/v1/customer/auth/refresh')
        .set('X-Store-Key', store.key)
        .send({ refreshToken: registered.body.refreshToken })
        .expect(401);
      await request(app.getHttpServer())
        .post('/v1/customer/auth/refresh')
        .set('X-Store-Key', store.key)
        .send({ refreshToken: newest.body.refreshToken })
        .expect(200);
    } finally {
      await cleanupAuthStores(prisma, stores);
    }
  });

  it('revokes the family when a used token is presented after the grace window', async () => {
    const stores: AuthStoreFixture[] = [];
    try {
      const store = await createAuthStoreFixture(prisma);
      stores.push(store);
      const registered = await registerCustomer(app, store, { email: uniqueEmail() }).expect(201);
      const newest = await request(app.getHttpServer())
        .post('/v1/customer/auth/refresh')
        .set('X-Store-Key', store.key)
        .send({ refreshToken: registered.body.refreshToken })
        .expect(200);
      const pepper = process.env.REFRESH_TOKEN_PEPPER;
      if (!pepper) throw new Error('Test refresh-token pepper was not configured.');
      const tokenHash = hashRefreshToken(registered.body.refreshToken as string, pepper);
      await prisma.customerSession.update({
        where: { tokenHash },
        data: { usedAt: new Date(Date.now() - 60_000) },
      });
      await request(app.getHttpServer())
        .post('/v1/customer/auth/refresh')
        .set('X-Store-Key', store.key)
        .send({ refreshToken: registered.body.refreshToken })
        .expect(401);
      const latestRefresh = await request(app.getHttpServer())
        .post('/v1/customer/auth/refresh')
        .set('X-Store-Key', store.key)
        .send({ refreshToken: newest.body.refreshToken })
        .expect(401);
      expectSharedError(
        latestRefresh.body,
        'INVALID_REFRESH_TOKEN',
        'The refresh token is not valid.',
      );
      const me = await meRequest(app, store, newest.body.accessToken).expect(401);
      expectSharedError(me.body, 'INVALID_ACCESS_TOKEN', 'The access token is not valid.');
    } finally {
      await cleanupAuthStores(prisma, stores);
    }
  });

  it('rejects an expired refresh session with the generic refresh error', async () => {
    const stores: AuthStoreFixture[] = [];
    try {
      const store = await createAuthStoreFixture(prisma);
      stores.push(store);
      const registered = await registerCustomer(app, store, { email: uniqueEmail() }).expect(201);
      const pepper = process.env.REFRESH_TOKEN_PEPPER;
      if (!pepper) throw new Error('Test refresh-token pepper was not configured.');
      const tokenHash = hashRefreshToken(registered.body.refreshToken as string, pepper);
      const now = Date.now();
      await prisma.customerSession.update({
        where: { tokenHash },
        data: {
          createdAt: new Date(now - 2 * 86_400_000),
          expiresAt: new Date(now - 86_400_000),
        },
      });
      const response = await request(app.getHttpServer())
        .post('/v1/customer/auth/refresh')
        .set('X-Store-Key', store.key)
        .send({ refreshToken: registered.body.refreshToken })
        .expect(401);
      expectSharedError(response.body, 'INVALID_REFRESH_TOKEN', 'The refresh token is not valid.');
    } finally {
      await cleanupAuthStores(prisma, stores);
    }
  });

  it('rejects a revoked refresh session', async () => {
    const stores: AuthStoreFixture[] = [];
    try {
      const store = await createAuthStoreFixture(prisma);
      stores.push(store);
      const registered = await registerCustomer(app, store, { email: uniqueEmail() }).expect(201);
      const pepper = process.env.REFRESH_TOKEN_PEPPER;
      if (!pepper) throw new Error('Test refresh-token pepper was not configured.');
      const tokenHash = hashRefreshToken(registered.body.refreshToken as string, pepper);
      await prisma.customerSession.update({
        where: { tokenHash },
        data: { revokedAt: new Date() },
      });
      const response = await request(app.getHttpServer())
        .post('/v1/customer/auth/refresh')
        .set('X-Store-Key', store.key)
        .send({ refreshToken: registered.body.refreshToken })
        .expect(401);
      expectSharedError(response.body, 'INVALID_REFRESH_TOKEN', 'The refresh token is not valid.');
    } finally {
      await cleanupAuthStores(prisma, stores);
    }
  });

  it('rejects refresh after the customer is disabled', async () => {
    const stores: AuthStoreFixture[] = [];
    try {
      const store = await createAuthStoreFixture(prisma);
      stores.push(store);
      const registered = await registerCustomer(app, store, { email: uniqueEmail() }).expect(201);
      await prisma.customer.update({
        where: { id: registered.body.customer.id },
        data: { status: 'DISABLED' },
      });
      const response = await request(app.getHttpServer())
        .post('/v1/customer/auth/refresh')
        .set('X-Store-Key', store.key)
        .send({ refreshToken: registered.body.refreshToken })
        .expect(401);
      expectSharedError(response.body, 'INVALID_REFRESH_TOKEN', 'The refresh token is not valid.');
    } finally {
      await cleanupAuthStores(prisma, stores);
    }
  });

  it('does not consume a store A refresh token when it is presented with store B key', async () => {
    const stores: AuthStoreFixture[] = [];
    try {
      const storeA = await createAuthStoreFixture(prisma);
      stores.push(storeA);
      const storeB = await createAuthStoreFixture(prisma);
      stores.push(storeB);
      const registered = await registerCustomer(app, storeA, { email: uniqueEmail() }).expect(201);
      const crossed = await request(app.getHttpServer())
        .post('/v1/customer/auth/refresh')
        .set('X-Store-Key', storeB.key)
        .send({ refreshToken: registered.body.refreshToken })
        .expect(401);
      expectSharedError(crossed.body, 'INVALID_REFRESH_TOKEN', 'The refresh token is not valid.');
      await request(app.getHttpServer())
        .post('/v1/customer/auth/refresh')
        .set('X-Store-Key', storeA.key)
        .send({ refreshToken: registered.body.refreshToken })
        .expect(200);
    } finally {
      await cleanupAuthStores(prisma, stores);
    }
  });

  it.each(['malformed', 'too-short'] as const)(
    'rejects a %s token as INVALID_REFRESH_TOKEN',
    async (kind) => {
      const stores: AuthStoreFixture[] = [];
      try {
        const store = await createAuthStoreFixture(prisma);
        stores.push(store);
        const token = kind === 'malformed' ? 'not a refresh token' : 'rt_short';
        const response = await request(app.getHttpServer())
          .post('/v1/customer/auth/refresh')
          .set('X-Store-Key', store.key)
          .send({ refreshToken: token })
          .expect(401);
        expectSharedError(
          response.body,
          'INVALID_REFRESH_TOKEN',
          'The refresh token is not valid.',
        );
      } finally {
        await cleanupAuthStores(prisma, stores);
      }
    },
  );
});
