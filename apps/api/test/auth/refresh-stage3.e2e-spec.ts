import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { PrismaService } from '../../src/infra/database/prisma.service.js';
import { hashRefreshToken } from '../../src/common/auth/refresh-token.js';
import { PasswordService } from '../../src/common/auth/password.service.js';
import { StaffSessionService } from '../../src/common/auth/staff-session.service.js';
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
import { TestSupportModule } from '../support/test-support.module.js';

const INVALID_REFRESH = 'INVALID_REFRESH_TOKEN';
const INVALID_ACCESS = 'INVALID_ACCESS_TOKEN';
const INVALID_REFRESH_MESSAGE = 'The refresh token is not valid.';

describe('Stage 3 refresh behavior over HTTP', () => {
  vi.setConfig({ testTimeout: 30_000 });
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let passwords: PasswordService;
  let staffSessions: StaffSessionService;
  let close: (() => Promise<void>) | undefined;
  const stores: AuthStoreFixture[] = [];
  const users = new Set<string>();

  beforeEach(async () => {
    const started = await startAuthTestApplication({ imports: [TestSupportModule] });
    app = started.app;
    prisma = started.prisma;
    passwords = app.get(PasswordService);
    staffSessions = app.get(StaffSessionService);
    close = started.close;
  });
  afterEach(async () => {
    try {
      if (users.size) {
        await prisma.staffSession.deleteMany({ where: { userId: { in: [...users] } } });
        await prisma.membership.deleteMany({ where: { userId: { in: [...users] } } });
        await prisma.user.deleteMany({ where: { id: { in: [...users] } } });
      }
      users.clear();
      await cleanupAuthStores(prisma, stores.splice(0));
    } finally {
      await close?.();
      close = undefined;
    }
  });

  async function store(): Promise<AuthStoreFixture> {
    const fixture = await createAuthStoreFixture(prisma);
    stores.push(fixture);
    return fixture;
  }

  async function staffPrincipal(
    target: AuthStoreFixture,
    options: { platform?: boolean; membership?: boolean } = {},
  ) {
    const email = `refresh-${randomUUID()}@example.test`;
    const user = await prisma.user.create({
      data: {
        email,
        passwordHash: await passwords.hash(STRONG_PASSWORD),
        name: 'Refresh test staff',
        isPlatformAdmin: options.platform ?? false,
      },
      select: { id: true, email: true },
    });
    users.add(user.id);
    if (options.membership ?? !options.platform)
      await prisma.membership.create({
        data: { userId: user.id, storeId: target.id, role: 'OWNER' },
      });
    const pair = await staffSessions.create(user.id, target.id);
    return {
      userId: user.id,
      ...pair,
    };
  }

  function customerRefresh(target: AuthStoreFixture, refreshToken: string) {
    return request(app.getHttpServer())
      .post('/v1/customer/auth/refresh')
      .set('X-Store-Key', target.key)
      .send({ refreshToken });
  }

  function staffRefresh(refreshToken: string) {
    return request(app.getHttpServer()).post('/v1/staff/auth/refresh').send({ refreshToken });
  }

  function expectInvalidRefresh(response: { status: number; body: unknown }) {
    expect(response.status).toBe(401);
    expectSharedError(response.body, INVALID_REFRESH, INVALID_REFRESH_MESSAGE);
  }

  it('customer rotation makes the old refresh token unusable', async () => {
    const target = await store();
    const original = await registerCustomer(app, target, { email: uniqueEmail() }).expect(201);
    const rotated = await customerRefresh(target, original.body.refreshToken).expect(200);
    expect(rotated.body.refreshToken).not.toBe(original.body.refreshToken);
    expectInvalidRefresh(await customerRefresh(target, original.body.refreshToken));
  });

  it('customer reuse within grace rejects the old token without revoking the family', async () => {
    const target = await store();
    const original = await registerCustomer(app, target, { email: uniqueEmail() }).expect(201);
    const newest = await customerRefresh(target, original.body.refreshToken).expect(200);
    expectInvalidRefresh(await customerRefresh(target, original.body.refreshToken));
    await customerRefresh(target, newest.body.refreshToken).expect(200);
  });

  it('customer reuse after grace revokes refresh and access in the family', async () => {
    const target = await store();
    const original = await registerCustomer(app, target, { email: uniqueEmail() }).expect(201);
    const newest = await customerRefresh(target, original.body.refreshToken).expect(200);
    const latest = await customerRefresh(target, newest.body.refreshToken).expect(200);
    await meRequest(app, target, latest.body.accessToken).expect(200);
    const pepper = process.env.REFRESH_TOKEN_PEPPER;
    if (!pepper) throw new Error('Test refresh-token pepper was not configured.');
    await prisma.customerSession.update({
      where: { tokenHash: hashRefreshToken(original.body.refreshToken as string, pepper) },
      data: { usedAt: new Date(Date.now() - 11_000) },
    });
    expectInvalidRefresh(await customerRefresh(target, original.body.refreshToken));
    expectInvalidRefresh(await customerRefresh(target, latest.body.refreshToken));
    const access = await meRequest(app, target, latest.body.accessToken);
    expect(access.status).toBe(401);
    expectSharedError(access.body, INVALID_ACCESS, 'The access token is not valid.');
  });

  it('customer Store A refresh with Store B key is rejected without consuming Store A token', async () => {
    const storeA = await store();
    const storeB = await store();
    const original = await registerCustomer(app, storeA, { email: uniqueEmail() }).expect(201);
    expectInvalidRefresh(await customerRefresh(storeB, original.body.refreshToken));
    await customerRefresh(storeA, original.body.refreshToken).expect(200);
  });

  it('customer refresh token is rejected on staff refresh route', async () => {
    const target = await store();
    const customer = await registerCustomer(app, target, { email: uniqueEmail() }).expect(201);
    expectInvalidRefresh(await staffRefresh(customer.body.refreshToken));
    await customerRefresh(target, customer.body.refreshToken).expect(200);
  });

  it.each(['expired', 'revoked', 'malformed', 'unknown'] as const)(
    'customer %s refresh token has the generic invalid response',
    async (kind) => {
      const target = await store();
      const principal = await registerCustomer(app, target, { email: uniqueEmail() }).expect(201);
      const pepper = process.env.REFRESH_TOKEN_PEPPER;
      if (!pepper) throw new Error('Test refresh-token pepper was not configured.');
      const token = principal.body.refreshToken as string;
      if (kind === 'expired' || kind === 'revoked')
        await prisma.customerSession.update({
          where: { tokenHash: hashRefreshToken(token, pepper) },
          data:
            kind === 'expired'
              ? {
                  createdAt: new Date(Date.now() - 2 * 86_400_000),
                  expiresAt: new Date(Date.now() - 86_400_000),
                }
              : { revokedAt: new Date() },
        });
      const supplied =
        kind === 'malformed'
          ? 'rt_invalid-but-schema-valid-token-value'
          : kind === 'unknown'
            ? `rt_${'a'.repeat(32)}`
            : token;
      expectInvalidRefresh(await customerRefresh(target, supplied));
    },
  );

  it('customer refresh rejects a disabled customer', async () => {
    const target = await store();
    const principal = await registerCustomer(app, target, { email: uniqueEmail() }).expect(201);
    await prisma.customer.update({
      where: { id: principal.body.customer.id },
      data: { status: 'DISABLED' },
    });
    expectInvalidRefresh(await customerRefresh(target, principal.body.refreshToken));
  });

  it('customer refresh rejects a deleted customer as an unknown session', async () => {
    const target = await store();
    const principal = await registerCustomer(app, target, { email: uniqueEmail() }).expect(201);
    await prisma.customerSession.deleteMany({ where: { customerId: principal.body.customer.id } });
    await prisma.customer.delete({ where: { id: principal.body.customer.id } });
    expectInvalidRefresh(await customerRefresh(target, principal.body.refreshToken));
  });

  it('customer password change revokes other family but preserves current refresh and access', async () => {
    const target = await store();
    const principal = await registerCustomer(app, target, { email: uniqueEmail() }).expect(201);
    const otherFamily = await request(app.getHttpServer())
      .post('/v1/customer/auth/login')
      .set('X-Store-Key', target.key)
      .send({ email: principal.body.customer.email, password: STRONG_PASSWORD })
      .expect(200);
    await request(app.getHttpServer())
      .post('/v1/customer/auth/change-password')
      .set('X-Store-Key', target.key)
      .set('Authorization', `Bearer ${principal.body.accessToken}`)
      .send({ currentPassword: STRONG_PASSWORD, newPassword: 'New-Strong-Passphrase-883!' })
      .expect(204);
    expectInvalidRefresh(await customerRefresh(target, otherFamily.body.refreshToken));
    await customerRefresh(target, principal.body.refreshToken).expect(200);
    const me = await meRequest(app, target, principal.body.accessToken).expect(200);
    expect(me.body).toMatchObject({ id: principal.body.customer.id });
  });

  it('staff rotation makes the old refresh token unusable', async () => {
    const target = await store();
    const original = await staffPrincipal(target);
    const rotated = await staffRefresh(original.refreshToken).expect(200);
    expect(rotated.body.refreshToken).not.toBe(original.refreshToken);
    expectInvalidRefresh(await staffRefresh(original.refreshToken));
  });

  it('staff reuse within grace rejects the old token without revoking the family', async () => {
    const target = await store();
    const original = await staffPrincipal(target);
    const newest = await staffRefresh(original.refreshToken).expect(200);
    const latest = await staffRefresh(newest.body.refreshToken).expect(200);
    const latestMe = await request(app.getHttpServer())
      .get('/v1/staff/auth/me')
      .set('Authorization', `Bearer ${latest.body.accessToken}`)
      .expect(200);
    expect(latestMe.body).toMatchObject({ user: { id: original.userId } });
    expectInvalidRefresh(await staffRefresh(original.refreshToken));
    await staffRefresh(latest.body.refreshToken).expect(200);
  });

  it('staff reuse after grace revokes refresh and access in the family', async () => {
    const target = await store();
    const original = await staffPrincipal(target);
    const newest = await staffRefresh(original.refreshToken).expect(200);
    const latest = await staffRefresh(newest.body.refreshToken).expect(200);
    const latestMe = await request(app.getHttpServer())
      .get('/v1/staff/auth/me')
      .set('Authorization', `Bearer ${latest.body.accessToken}`)
      .expect(200);
    expect(latestMe.body).toMatchObject({ user: { id: original.userId } });
    const pepper = process.env.REFRESH_TOKEN_PEPPER;
    if (!pepper) throw new Error('Test refresh-token pepper was not configured.');
    await prisma.staffSession.update({
      where: { tokenHash: hashRefreshToken(original.refreshToken, pepper) },
      data: { usedAt: new Date(Date.now() - 11_000) },
    });
    expectInvalidRefresh(await staffRefresh(original.refreshToken));
    expectInvalidRefresh(await staffRefresh(latest.body.refreshToken));
    const me = await request(app.getHttpServer())
      .get('/v1/staff/auth/me')
      .set('Authorization', `Bearer ${latest.body.accessToken}`);
    expect(me.status).toBe(401);
    expectSharedError(me.body, INVALID_ACCESS, 'The access token is not valid.');
  });

  it('staff refresh token is rejected on customer refresh route', async () => {
    const target = await store();
    const staff = await staffPrincipal(target);
    expectInvalidRefresh(await customerRefresh(target, staff.refreshToken));
    await staffRefresh(staff.refreshToken).expect(200);
  });

  it.each(['expired', 'revoked', 'malformed', 'unknown'] as const)(
    'staff %s refresh token has the generic invalid response',
    async (kind) => {
      const target = await store();
      const principal = await staffPrincipal(target);
      const pepper = process.env.REFRESH_TOKEN_PEPPER;
      if (!pepper) throw new Error('Test refresh-token pepper was not configured.');
      if (kind === 'expired' || kind === 'revoked')
        await prisma.staffSession.update({
          where: { tokenHash: hashRefreshToken(principal.refreshToken, pepper) },
          data:
            kind === 'expired'
              ? {
                  createdAt: new Date(Date.now() - 2 * 86_400_000),
                  expiresAt: new Date(Date.now() - 86_400_000),
                }
              : { revokedAt: new Date() },
        });
      const supplied =
        kind === 'malformed'
          ? 'rt_invalid-but-schema-valid-token-value'
          : kind === 'unknown'
            ? `rt_${'b'.repeat(32)}`
            : principal.refreshToken;
      expectInvalidRefresh(await staffRefresh(supplied));
    },
  );

  it('staff refresh rejects a disabled user with the generic invalid response', async () => {
    const target = await store();
    const principal = await staffPrincipal(target);
    await prisma.user.update({ where: { id: principal.userId }, data: { status: 'DISABLED' } });
    expectInvalidRefresh(await staffRefresh(principal.refreshToken));
  });

  it('staff refresh rejects the token after sessions and user are deleted', async () => {
    const target = await store();
    const principal = await staffPrincipal(target);
    await prisma.staffSession.deleteMany({ where: { userId: principal.userId } });
    await prisma.membership.deleteMany({ where: { userId: principal.userId } });
    await prisma.user.delete({ where: { id: principal.userId } });
    expectInvalidRefresh(await staffRefresh(principal.refreshToken));
  });

  it('staff refresh after membership removal gives an unscoped replacement and old access fails', async () => {
    const target = await store();
    const principal = await staffPrincipal(target);
    await prisma.membership.deleteMany({ where: { storeId: target.id } });
    const replacement = await staffRefresh(principal.refreshToken).expect(200);
    const oldAccess = await request(app.getHttpServer())
      .get('/v1/staff/example')
      .set('Authorization', `Bearer ${principal.accessToken}`);
    expect(oldAccess.status).toBe(401);
    expectSharedError(oldAccess.body, INVALID_ACCESS, 'The access token is not valid.');
    const replacementMe = await request(app.getHttpServer())
      .get('/v1/staff/auth/me')
      .set('Authorization', `Bearer ${replacement.body.accessToken}`)
      .expect(200);
    expect(replacementMe.body.activeStore).toBeNull();
  });

  it('staff refresh after store suspension gives an unscoped replacement and old access is suspended', async () => {
    const target = await store();
    const principal = await staffPrincipal(target);
    await prisma.store.update({ where: { id: target.id }, data: { status: 'SUSPENDED' } });
    const replacement = await staffRefresh(principal.refreshToken).expect(200);
    const oldAccess = await request(app.getHttpServer())
      .get('/v1/staff/example')
      .set('Authorization', `Bearer ${principal.accessToken}`);
    expect(oldAccess.status).toBe(403);
    expectSharedError(oldAccess.body, 'STORE_SUSPENDED', 'This store is currently unavailable.');
    const replacementMe = await request(app.getHttpServer())
      .get('/v1/staff/auth/me')
      .set('Authorization', `Bearer ${replacement.body.accessToken}`)
      .expect(200);
    expect(replacementMe.body.activeStore).toBeNull();
  });

  it('staff refresh after platform flag removal gives an unscoped replacement and old access fails', async () => {
    const target = await store();
    const principal = await staffPrincipal(target, { platform: true, membership: true });
    await prisma.membership.deleteMany({ where: { userId: principal.userId, storeId: target.id } });
    await prisma.user.update({ where: { id: principal.userId }, data: { isPlatformAdmin: false } });
    const replacement = await staffRefresh(principal.refreshToken).expect(200);
    const oldAccess = await request(app.getHttpServer())
      .get('/v1/staff/example')
      .set('Authorization', `Bearer ${principal.accessToken}`);
    expect(oldAccess.status).toBe(401);
    expectSharedError(oldAccess.body, INVALID_ACCESS, 'The access token is not valid.');
    const replacementMe = await request(app.getHttpServer())
      .get('/v1/staff/auth/me')
      .set('Authorization', `Bearer ${replacement.body.accessToken}`);
    expect(replacementMe.status, JSON.stringify(replacementMe.body)).toBe(200);
    expect(replacementMe.body.activeStore).toBeNull();
  });
});
