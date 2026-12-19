import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { PrismaService } from '../../src/infra/database/prisma.service.js';
import { generateRefreshToken, hashRefreshToken } from '../../src/common/auth/refresh-token.js';
import {
  cleanupAuthStores,
  createAuthStoreFixture,
  expectSharedError,
  meRequest,
  registerCustomer,
  STRONG_PASSWORD,
  uniqueEmail,
  type AuthStoreFixture,
} from './auth-fixtures.js';
import { startAuthTestApplication } from './auth-e2e-setup.js';

describe('customer logout e2e', () => {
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

  it('logs out without Authorization and revokes its family and access session', async () => {
    const stores: AuthStoreFixture[] = [];
    try {
      const store = await createAuthStoreFixture(prisma);
      stores.push(store);
      const registered = await registerCustomer(app, store, { email: uniqueEmail() }).expect(201);
      await request(app.getHttpServer())
        .post('/v1/customer/auth/logout')
        .set('X-Store-Key', store.key)
        .send({ refreshToken: registered.body.refreshToken })
        .expect(204);
      await request(app.getHttpServer())
        .post('/v1/customer/auth/refresh')
        .set('X-Store-Key', store.key)
        .send({ refreshToken: registered.body.refreshToken })
        .expect(401);
      const me = await meRequest(app, store, registered.body.accessToken).expect(401);
      expectSharedError(me.body, 'INVALID_ACCESS_TOKEN', 'The access token is not valid.');
    } finally {
      await cleanupAuthStores(prisma, stores);
    }
  });

  it.each(['unknown', 'malformed', 'already revoked'] as const)(
    'makes logout idempotent for an %s refresh token',
    async (kind) => {
      const stores: AuthStoreFixture[] = [];
      try {
        const store = await createAuthStoreFixture(prisma);
        stores.push(store);
        let token = kind === 'unknown' ? generateRefreshToken() : 'rt_short';
        if (kind === 'already revoked') {
          const registered = await registerCustomer(app, store, { email: uniqueEmail() }).expect(
            201,
          );
          token = registered.body.refreshToken as string;
          const pepper = process.env.REFRESH_TOKEN_PEPPER;
          if (!pepper) throw new Error('Test refresh-token pepper was not configured.');
          const tokenHash = hashRefreshToken(token, pepper);
          await prisma.customerSession.update({
            where: { tokenHash },
            data: { revokedAt: new Date() },
          });
        }
        await request(app.getHttpServer())
          .post('/v1/customer/auth/logout')
          .set('X-Store-Key', store.key)
          .send({ refreshToken: token })
          .expect(204);
      } finally {
        await cleanupAuthStores(prisma, stores);
      }
    },
  );

  it('keeps a second family of the same customer active after logging out one family', async () => {
    const stores: AuthStoreFixture[] = [];
    try {
      const store = await createAuthStoreFixture(prisma);
      stores.push(store);
      const first = await registerCustomer(app, store, { email: uniqueEmail() }).expect(201);
      const secondFamily = await request(app.getHttpServer())
        .post('/v1/customer/auth/login')
        .set('X-Store-Key', store.key)
        .send({ email: first.body.customer.email, password: STRONG_PASSWORD })
        .expect(200);
      await request(app.getHttpServer())
        .post('/v1/customer/auth/logout')
        .set('X-Store-Key', store.key)
        .send({ refreshToken: first.body.refreshToken })
        .expect(204);
      await request(app.getHttpServer())
        .post('/v1/customer/auth/refresh')
        .set('X-Store-Key', store.key)
        .send({ refreshToken: first.body.refreshToken })
        .expect(401);
      await request(app.getHttpServer())
        .post('/v1/customer/auth/refresh')
        .set('X-Store-Key', store.key)
        .send({ refreshToken: secondFamily.body.refreshToken })
        .expect(200);
    } finally {
      await cleanupAuthStores(prisma, stores);
    }
  });

  it('logout-all revokes every family for its customer but leaves another customer active', async () => {
    const stores: AuthStoreFixture[] = [];
    try {
      const store = await createAuthStoreFixture(prisma);
      stores.push(store);
      const first = await registerCustomer(app, store, { email: uniqueEmail() }).expect(201);
      const firstSecondFamily = await request(app.getHttpServer())
        .post('/v1/customer/auth/login')
        .set('X-Store-Key', store.key)
        .send({ email: first.body.customer.email, password: STRONG_PASSWORD })
        .expect(200);
      const other = await registerCustomer(app, store, { email: uniqueEmail() }).expect(201);
      await request(app.getHttpServer())
        .post('/v1/customer/auth/logout-all')
        .set('X-Store-Key', store.key)
        .set('Authorization', `Bearer ${first.body.accessToken}`)
        .expect(204);
      for (const refreshToken of [first.body.refreshToken, firstSecondFamily.body.refreshToken]) {
        await request(app.getHttpServer())
          .post('/v1/customer/auth/refresh')
          .set('X-Store-Key', store.key)
          .send({ refreshToken })
          .expect(401);
      }
      await request(app.getHttpServer())
        .post('/v1/customer/auth/refresh')
        .set('X-Store-Key', store.key)
        .send({ refreshToken: other.body.refreshToken })
        .expect(200);
    } finally {
      await cleanupAuthStores(prisma, stores);
    }
  });

  it('counts a wrong current password as a failed login attempt', async () => {
    const stores: AuthStoreFixture[] = [];
    try {
      const store = await createAuthStoreFixture(prisma);
      stores.push(store);
      const registered = await registerCustomer(app, store, { email: uniqueEmail() }).expect(201);
      const id = registered.body.customer.id as string;
      const before = await prisma.customer.findUniqueOrThrow({ where: { id } });
      const response = await request(app.getHttpServer())
        .post('/v1/customer/auth/change-password')
        .set('X-Store-Key', store.key)
        .set('Authorization', `Bearer ${registered.body.accessToken}`)
        .send({
          currentPassword: 'Wrong-Current-Password-77!',
          newPassword: 'New-Strong-Passphrase-82!',
        })
        .expect(401);
      expectSharedError(
        response.body,
        'INVALID_CREDENTIALS',
        'The email or password is not correct.',
      );
      const after = await prisma.customer.findUniqueOrThrow({ where: { id } });
      expect(after.failedLoginCount).toBe(before.failedLoginCount + 1);
    } finally {
      await cleanupAuthStores(prisma, stores);
    }
  });

  it('changes the password, revokes other families, and keeps the authenticated family active', async () => {
    const stores: AuthStoreFixture[] = [];
    try {
      const store = await createAuthStoreFixture(prisma);
      stores.push(store);
      const email = uniqueEmail();
      const current = await registerCustomer(app, store, { email }).expect(201);
      const otherFamily = await request(app.getHttpServer())
        .post('/v1/customer/auth/login')
        .set('X-Store-Key', store.key)
        .send({ email, password: STRONG_PASSWORD })
        .expect(200);
      await request(app.getHttpServer())
        .post('/v1/customer/auth/change-password')
        .set('X-Store-Key', store.key)
        .set('Authorization', `Bearer ${current.body.accessToken}`)
        .send({ currentPassword: STRONG_PASSWORD, newPassword: 'New-Strong-Passphrase-82!' })
        .expect(204);
      const oldLogin = await request(app.getHttpServer())
        .post('/v1/customer/auth/login')
        .set('X-Store-Key', store.key)
        .send({ email, password: STRONG_PASSWORD })
        .expect(401);
      expectSharedError(
        oldLogin.body,
        'INVALID_CREDENTIALS',
        'The email or password is not correct.',
      );
      await request(app.getHttpServer())
        .post('/v1/customer/auth/login')
        .set('X-Store-Key', store.key)
        .send({ email, password: 'New-Strong-Passphrase-82!' })
        .expect(200);
      await request(app.getHttpServer())
        .post('/v1/customer/auth/refresh')
        .set('X-Store-Key', store.key)
        .send({ refreshToken: otherFamily.body.refreshToken })
        .expect(401);
      await request(app.getHttpServer())
        .post('/v1/customer/auth/refresh')
        .set('X-Store-Key', store.key)
        .send({ refreshToken: current.body.refreshToken })
        .expect(200);
    } finally {
      await cleanupAuthStores(prisma, stores);
    }
  });

  it('rejects a weak new password', async () => {
    const stores: AuthStoreFixture[] = [];
    try {
      const store = await createAuthStoreFixture(prisma);
      stores.push(store);
      const registered = await registerCustomer(app, store, { email: uniqueEmail() }).expect(201);
      const response = await request(app.getHttpServer())
        .post('/v1/customer/auth/change-password')
        .set('X-Store-Key', store.key)
        .set('Authorization', `Bearer ${registered.body.accessToken}`)
        .send({ currentPassword: STRONG_PASSWORD, newPassword: 'password1234' })
        .expect(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
    } finally {
      await cleanupAuthStores(prisma, stores);
    }
  });
});
