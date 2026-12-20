import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { PrismaService } from '../../src/infra/database/prisma.service.js';
import { PasswordService } from '../../src/common/auth/password.service.js';
import { StaffSessionService } from '../../src/common/auth/staff-session.service.js';
import { hashRefreshToken } from '../../src/common/auth/refresh-token.js';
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

const INVALID_ACCESS = 'INVALID_ACCESS_TOKEN';
const INVALID_ACCESS_MESSAGE = 'The access token is not valid.';
const FORBIDDEN = 'FORBIDDEN';
const FORBIDDEN_MESSAGE = 'You do not have permission to perform this action.';

describe('Stage 3 live authentication state over HTTP', () => {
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

  async function staffPrincipal(target: AuthStoreFixture, options: { platform?: boolean } = {}) {
    const user = await prisma.user.create({
      data: {
        email: `live-state-${randomUUID()}@example.test`,
        passwordHash: await passwords.hash(STRONG_PASSWORD),
        name: 'Live state staff',
        isPlatformAdmin: options.platform ?? false,
      },
      select: { id: true },
    });
    users.add(user.id);
    if (!options.platform)
      await prisma.membership.create({
        data: { userId: user.id, storeId: target.id, role: 'OWNER' },
      });
    const pair = await staffSessions.create(user.id, target.id);
    return { userId: user.id, ...pair };
  }

  async function platformPrincipal(target: AuthStoreFixture) {
    const principal = await staffPrincipal(target, { platform: true });
    return principal;
  }

  async function expectCustomerPrincipal(
    target: AuthStoreFixture,
    accessToken: string,
    id: string,
  ) {
    const response = await meRequest(app, target, accessToken).expect(200);
    expect(response.body).toMatchObject({ id });
  }

  async function expectStaffPrincipal(accessToken: string, id: string) {
    const response = await request(app.getHttpServer())
      .get('/v1/staff/auth/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(response.body.user).toMatchObject({ id });
  }

  function expectInvalidAccess(response: { status: number; body: unknown }) {
    expect(response.status).toBe(401);
    expectSharedError(response.body, INVALID_ACCESS, INVALID_ACCESS_MESSAGE);
  }

  function expectForbidden(response: { status: number; body: unknown }) {
    expect(response.status).toBe(403);
    expectSharedError(response.body, FORBIDDEN, FORBIDDEN_MESSAGE);
  }

  it('customer guard rejects a revoked session after the token first works', async () => {
    const target = await store();
    const principal = await registerCustomer(app, target, { email: uniqueEmail() }).expect(201);
    await expectCustomerPrincipal(target, principal.body.accessToken, principal.body.customer.id);
    const pepper = process.env.REFRESH_TOKEN_PEPPER;
    if (!pepper) throw new Error('Test refresh-token pepper was not configured.');
    await prisma.customerSession.update({
      where: { tokenHash: hashRefreshToken(principal.body.refreshToken as string, pepper) },
      data: { revokedAt: new Date() },
    });
    expectInvalidAccess(await meRequest(app, target, principal.body.accessToken));
  });

  it('customer guard rejects every family after logout-all', async () => {
    const target = await store();
    const principal = await registerCustomer(app, target, { email: uniqueEmail() }).expect(201);
    await expectCustomerPrincipal(target, principal.body.accessToken, principal.body.customer.id);
    await prisma.customerSession.updateMany({
      where: { customerId: principal.body.customer.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    expectInvalidAccess(await meRequest(app, target, principal.body.accessToken));
  });

  it('customer guard rejects a disabled customer after the token first works', async () => {
    const target = await store();
    const principal = await registerCustomer(app, target, { email: uniqueEmail() }).expect(201);
    await expectCustomerPrincipal(target, principal.body.accessToken, principal.body.customer.id);
    await prisma.customer.update({
      where: { id: principal.body.customer.id },
      data: { status: 'DISABLED' },
    });
    expectInvalidAccess(await meRequest(app, target, principal.body.accessToken));
  });

  it('customer guard rejects a token after sessions and customer are deleted', async () => {
    const target = await store();
    const principal = await registerCustomer(app, target, { email: uniqueEmail() }).expect(201);
    await expectCustomerPrincipal(target, principal.body.accessToken, principal.body.customer.id);
    await prisma.$transaction([
      prisma.customerSession.deleteMany({ where: { customerId: principal.body.customer.id } }),
      prisma.customer.delete({ where: { id: principal.body.customer.id } }),
    ]);
    expectInvalidAccess(await meRequest(app, target, principal.body.accessToken));
  });

  it('customer guard rejects another family after password change', async () => {
    const target = await store();
    const otherFamily = await registerCustomer(app, target, { email: uniqueEmail() }).expect(201);
    const currentFamily = await request(app.getHttpServer())
      .post('/v1/customer/auth/login')
      .set('X-Store-Key', target.key)
      .send({ email: otherFamily.body.customer.email, password: STRONG_PASSWORD })
      .expect(200);
    await expectCustomerPrincipal(
      target,
      otherFamily.body.accessToken,
      otherFamily.body.customer.id,
    );
    await request(app.getHttpServer())
      .post('/v1/customer/auth/change-password')
      .set('X-Store-Key', target.key)
      .set('Authorization', `Bearer ${currentFamily.body.accessToken}`)
      .send({ currentPassword: STRONG_PASSWORD, newPassword: 'Next-Strong-Passphrase-481!' })
      .expect(204);
    expectInvalidAccess(await meRequest(app, target, otherFamily.body.accessToken));
  });

  it('customer guard rejects the token while its store is suspended', async () => {
    const target = await store();
    const principal = await registerCustomer(app, target, { email: uniqueEmail() }).expect(201);
    await expectCustomerPrincipal(target, principal.body.accessToken, principal.body.customer.id);
    await prisma.store.update({ where: { id: target.id }, data: { status: 'SUSPENDED' } });
    const response = await meRequest(app, target, principal.body.accessToken);
    expect(response.status).toBe(403);
    expectSharedError(response.body, 'STORE_SUSPENDED', 'This store is currently unavailable.');
  });

  it('staff guard rejects a revoked session after the token first works', async () => {
    const target = await store();
    const principal = await staffPrincipal(target);
    await expectStaffPrincipal(principal.accessToken, principal.userId);
    const session = await prisma.staffSession.findFirstOrThrow({
      where: { userId: principal.userId },
      select: { id: true },
    });
    await prisma.staffSession.update({
      where: { id: session.id },
      data: { revokedAt: new Date() },
    });
    expectInvalidAccess(
      await request(app.getHttpServer())
        .get('/v1/staff/auth/me')
        .set('Authorization', `Bearer ${principal.accessToken}`),
    );
  });

  it('staff guard rejects a disabled user after the token first works', async () => {
    const target = await store();
    const principal = await staffPrincipal(target);
    await expectStaffPrincipal(principal.accessToken, principal.userId);
    await prisma.user.update({ where: { id: principal.userId }, data: { status: 'DISABLED' } });
    expectInvalidAccess(
      await request(app.getHttpServer())
        .get('/v1/staff/auth/me')
        .set('Authorization', `Bearer ${principal.accessToken}`),
    );
  });

  it('staff guard rejects a user after membership removal', async () => {
    const target = await store();
    const principal = await staffPrincipal(target);
    await expectStaffPrincipal(principal.accessToken, principal.userId);
    await prisma.membership.deleteMany({ where: { userId: principal.userId, storeId: target.id } });
    expectInvalidAccess(
      await request(app.getHttpServer())
        .get('/v1/staff/example')
        .set('Authorization', `Bearer ${principal.accessToken}`),
    );
  });

  it('permission guard applies OWNER to STAFF downgrade on the next request', async () => {
    const target = await store();
    const principal = await staffPrincipal(target);
    await expectStaffPrincipal(principal.accessToken, principal.userId);
    await request(app.getHttpServer())
      .get('/v1/_test/staff-refund')
      .set('Authorization', `Bearer ${principal.accessToken}`)
      .expect(200);
    await prisma.membership.updateMany({
      where: { userId: principal.userId, storeId: target.id },
      data: { role: 'STAFF' },
    });
    expectForbidden(
      await request(app.getHttpServer())
        .get('/v1/_test/staff-refund')
        .set('Authorization', `Bearer ${principal.accessToken}`),
    );
  });

  it('staff guard rejects an old token after switch-store', async () => {
    const target = await store();
    const nextStore = await store();
    const principal = await staffPrincipal(target);
    await prisma.membership.create({
      data: { userId: principal.userId, storeId: nextStore.id, role: 'ADMIN' },
    });
    await expectStaffPrincipal(principal.accessToken, principal.userId);
    await request(app.getHttpServer())
      .post('/v1/staff/auth/switch-store')
      .set('Authorization', `Bearer ${principal.accessToken}`)
      .send({ storeId: nextStore.id })
      .expect(200);
    expectInvalidAccess(
      await request(app.getHttpServer())
        .get('/v1/staff/auth/me')
        .set('Authorization', `Bearer ${principal.accessToken}`),
    );
  });

  it('staff guard rejects an active-store token while the store is suspended', async () => {
    const target = await store();
    const principal = await staffPrincipal(target);
    await expectStaffPrincipal(principal.accessToken, principal.userId);
    await prisma.store.update({ where: { id: target.id }, data: { status: 'SUSPENDED' } });
    const response = await request(app.getHttpServer())
      .get('/v1/staff/example')
      .set('Authorization', `Bearer ${principal.accessToken}`);
    expect(response.status).toBe(403);
    expectSharedError(response.body, 'STORE_SUSPENDED', 'This store is currently unavailable.');
  });

  it('staff guard rejects a platform session without membership after platform demotion', async () => {
    const target = await store();
    const principal = await platformPrincipal(target);
    await expectStaffPrincipal(principal.accessToken, principal.userId);
    await request(app.getHttpServer())
      .get('/v1/_test/staff-refund')
      .set('Authorization', `Bearer ${principal.accessToken}`)
      .expect(200);
    await prisma.user.update({ where: { id: principal.userId }, data: { isPlatformAdmin: false } });
    expectInvalidAccess(
      await request(app.getHttpServer())
        .get('/v1/_test/staff-refund')
        .set('Authorization', `Bearer ${principal.accessToken}`),
    );
  });

  it('platform guard returns forbidden after platform demotion without membership', async () => {
    const target = await store();
    const principal = await platformPrincipal(target);
    await expectStaffPrincipal(principal.accessToken, principal.userId);
    await request(app.getHttpServer())
      .get('/v1/_test/platform-only')
      .set('Authorization', `Bearer ${principal.accessToken}`)
      .expect(200);
    await prisma.user.update({ where: { id: principal.userId }, data: { isPlatformAdmin: false } });
    expectForbidden(
      await request(app.getHttpServer())
        .get('/v1/_test/platform-only')
        .set('Authorization', `Bearer ${principal.accessToken}`),
    );
  });

  it('platform guard rejects a disabled user after the token first works', async () => {
    const target = await store();
    const principal = await platformPrincipal(target);
    await expectStaffPrincipal(principal.accessToken, principal.userId);
    await request(app.getHttpServer())
      .get('/v1/_test/platform-only')
      .set('Authorization', `Bearer ${principal.accessToken}`)
      .expect(200);
    await prisma.user.update({ where: { id: principal.userId }, data: { status: 'DISABLED' } });
    expectInvalidAccess(
      await request(app.getHttpServer())
        .get('/v1/_test/platform-only')
        .set('Authorization', `Bearer ${principal.accessToken}`),
    );
  });

  it('store resolver rejects a revoked API key after it first resolves the store', async () => {
    const target = await store();
    const before = await request(app.getHttpServer())
      .get('/v1/store')
      .set('X-Store-Key', target.key)
      .expect(200);
    expect(before.body).toMatchObject({ slug: target.slug });
    await prisma.storeApiKey.updateMany({
      where: { storeId: target.id },
      data: { revokedAt: new Date() },
    });
    const response = await request(app.getHttpServer())
      .get('/v1/store')
      .set('X-Store-Key', target.key);
    expect(response.status).toBe(401);
    expectSharedError(response.body, 'INVALID_STORE_KEY', 'The store key is not valid.');
  });

  it('store resolver rejects a suspended store after its key first resolves', async () => {
    const target = await store();
    const before = await request(app.getHttpServer())
      .get('/v1/store')
      .set('X-Store-Key', target.key)
      .expect(200);
    expect(before.body).toMatchObject({ slug: target.slug });
    await prisma.store.update({ where: { id: target.id }, data: { status: 'SUSPENDED' } });
    const response = await request(app.getHttpServer())
      .get('/v1/store')
      .set('X-Store-Key', target.key);
    expect(response.status).toBe(403);
    expectSharedError(response.body, 'STORE_SUSPENDED', 'This store is currently unavailable.');
  });

  it('store resolver applies store restoration on the next request', async () => {
    const target = await store();
    const before = await request(app.getHttpServer())
      .get('/v1/store')
      .set('X-Store-Key', target.key)
      .expect(200);
    expect(before.body).toMatchObject({ slug: target.slug });
    await prisma.store.update({ where: { id: target.id }, data: { status: 'SUSPENDED' } });
    const suspended = await request(app.getHttpServer())
      .get('/v1/store')
      .set('X-Store-Key', target.key);
    expect(suspended.status).toBe(403);
    expectSharedError(suspended.body, 'STORE_SUSPENDED', 'This store is currently unavailable.');
    await prisma.store.update({ where: { id: target.id }, data: { status: 'ACTIVE' } });
    const restored = await request(app.getHttpServer())
      .get('/v1/store')
      .set('X-Store-Key', target.key)
      .expect(200);
    expect(restored.body).toMatchObject({ slug: target.slug });
  });
});
