import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { getOptionsToken, type ThrottlerModuleOptions } from '@nestjs/throttler';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CreateTestAppOptions } from '../support/create-test-app.js';
import { PrismaService } from '../../src/infra/database/prisma.service.js';
import { PasswordService } from '../../src/common/auth/password.service.js';
import { AccessTokenService } from '../../src/common/auth/access-token.service.js';
import { StaffSessionService } from '../../src/common/auth/staff-session.service.js';
import { AppConfigService } from '../../src/config/config.service.js';
import { validateEnvironment } from '../../src/config/env.schema.js';
import {
  createAuthStoreFixture,
  cleanupAuthStores,
  expectValidationError,
  STRONG_PASSWORD,
  type AuthStoreFixture,
} from './auth-fixtures.js';

describe('staff auth routes (test database)', () => {
  vi.setConfig({ testTimeout: 30_000 });
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let passwords: PasswordService;
  let sessions: StaffSessionService;
  let throttleApp: NestExpressApplication;
  let createTestAppForSuite: typeof import('../support/create-test-app.js').createTestApp;
  let closeTestAppForSuite: typeof import('../support/create-test-app.js').closeTestApp;
  const users = new Set<string>();
  const stores: AuthStoreFixture[] = [];
  const priorEnv = new Map<string, string | undefined>();
  const uniqueStaffEmail = () => `staff-${randomUUID()}@example.test`;
  function expectNoSubmittedSecrets(body: unknown, values: readonly string[]): void {
    const serialized = JSON.stringify(body);
    for (const value of values) expect(serialized).not.toContain(value);
    const error = (body as { error?: Record<string, unknown> }).error;
    expect(error).not.toHaveProperty('password');
    expect(error).not.toHaveProperty('refreshToken');
    expect(error).not.toHaveProperty('accessToken');
    expect(error).not.toHaveProperty('token');
  }

  beforeAll(async () => {
    for (const [name, value] of Object.entries({
      STAFF_AUTH_RATE_LIMIT_MAX: '1000',
      STAFF_AUTH_RATE_LIMIT_TTL_SECONDS: '60',
    })) {
      priorEnv.set(name, process.env[name]);
      process.env[name] = value;
    }
    // ConfigModule.forRoot() reads and validates the environment while AppModule is imported.
    const appSupport = await import('../support/create-test-app.js');
    const { TestSupportModule } = await import('../support/test-support.module.js');
    createTestAppForSuite = appSupport.createTestApp;
    closeTestAppForSuite = appSupport.closeTestApp;
    app = await createTestAppForSuite({ imports: [TestSupportModule] });
    const throttlerOptions = app.get<ThrottlerModuleOptions>(getOptionsToken());
    const mainStaffLoginThrottle = Array.isArray(throttlerOptions)
      ? throttlerOptions.find(({ name }) => name === 'staffLogin')
      : throttlerOptions.throttlers.find(({ name }) => name === 'staffLogin');
    expect(typeof mainStaffLoginThrottle?.limit).toBe('function');
    expect(
      (mainStaffLoginThrottle?.limit as () => number)(),
      'main E2E app staff-login limit must be raised',
    ).toBe(1000);
    expect((mainStaffLoginThrottle?.ttl as () => number)()).toBe(60_000);
    prisma = app.get(PrismaService);
    passwords = app.get(PasswordService);
    sessions = app.get(StaffSessionService);
  });
  afterEach(async () => {
    if (users.size) {
      await prisma.staffSession.deleteMany({ where: { userId: { in: [...users] } } });
      await prisma.membership.deleteMany({ where: { userId: { in: [...users] } } });
      await prisma.user.deleteMany({ where: { id: { in: [...users] } } });
    }
    users.clear();
    await cleanupAuthStores(prisma, stores.splice(0));
  });
  afterAll(async () => {
    if (app) await closeTestAppForSuite(app);
    for (const [name, value] of priorEnv) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  async function newStore(): Promise<AuthStoreFixture> {
    const store = await createAuthStoreFixture(prisma);
    stores.push(store);
    return store;
  }

  async function newUser(
    options: {
      email?: string;
      status?: 'ACTIVE' | 'DISABLED';
      store?: AuthStoreFixture;
      platform?: boolean;
      locked?: boolean;
    } = {},
  ) {
    const email = options.email ?? uniqueStaffEmail();
    const user = await prisma.user.create({
      data: {
        id: randomUUID(),
        email,
        passwordHash: await passwords.hash(STRONG_PASSWORD),
        name: 'Staff Auth E2E',
        status: options.status ?? 'ACTIVE',
        isPlatformAdmin: options.platform ?? false,
        lockedUntil: options.locked ? new Date(Date.now() + 60_000) : null,
      },
      select: { id: true, email: true },
    });
    users.add(user.id);
    if (options.store)
      await prisma.membership.create({
        data: { userId: user.id, storeId: options.store.id, role: 'OWNER' },
      });
    return user;
  }

  it('logs in, lists membership status, and selects the sole ACTIVE store', async () => {
    const store = await newStore();
    const user = await newUser({ store });
    await prisma.user.update({
      where: { id: user.id },
      data: { failedLoginCount: 2, lockedUntil: new Date(Date.now() - 1_000) },
    });
    const response = await request(app.getHttpServer())
      .post('/v1/staff/auth/login')
      .send({ email: user.email, password: STRONG_PASSWORD });
    expect(
      response.status,
      `login errorCode=${response.body?.error?.code ?? 'none'} body=${JSON.stringify(response.body)}`,
    ).toBe(200);
    expect(response.body).toMatchObject({
      activeStoreId: store.id,
      memberships: [{ storeId: store.id, slug: store.slug, storeStatus: 'ACTIVE' }],
      tokenType: 'Bearer',
    });
    expect(response.body.accessToken).toEqual(expect.any(String));
    expect(response.body.refreshToken).toMatch(/^rt_/);
    const savedUser = await prisma.user.findUnique({
      where: { id: user.id },
      select: { failedLoginCount: true, lockedUntil: true, lastLoginAt: true },
    });
    expect(savedUser).toMatchObject({ failedLoginCount: 0, lockedUntil: null });
    expect(savedUser?.lastLoginAt).toBeInstanceOf(Date);
  });

  it('uses identical generic responses for unknown, bad-password, disabled and locked accounts', async () => {
    const store = await newStore();
    const badPassword = await newUser({ store });
    const disabled = await newUser({ store, status: 'DISABLED' });
    const locked = await newUser({ store, locked: true });
    const attempts = [
      { email: uniqueStaffEmail(), password: STRONG_PASSWORD },
      { email: badPassword.email, password: 'Wrong-Staff-Password-227!' },
      { email: disabled.email, password: STRONG_PASSWORD },
      { email: locked.email, password: STRONG_PASSWORD },
    ];
    const requestId = randomUUID();
    const responses = [];
    for (const body of attempts)
      responses.push(
        await request(app.getHttpServer())
          .post('/v1/staff/auth/login')
          .set('X-Request-Id', requestId)
          .send(body),
      );
    for (const response of responses) {
      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe('INVALID_CREDENTIALS');
    }
    expect(responses.slice(1).map(({ body }) => body)).toEqual([
      responses[0]?.body,
      responses[0]?.body,
      responses[0]?.body,
    ]);
  });

  it('uses dummy password verification for unknown, disabled and locked users', async () => {
    const verify = vi.spyOn(passwords, 'verifyOrDummy');
    const disabled = await newUser({ status: 'DISABLED' });
    const locked = await newUser({ locked: true });
    for (const email of [uniqueStaffEmail(), disabled.email, locked.email]) {
      await request(app.getHttpServer())
        .post('/v1/staff/auth/login')
        .send({ email, password: STRONG_PASSWORD })
        .expect(401);
    }
    expect(verify.mock.calls).toEqual([
      [null, STRONG_PASSWORD],
      [null, STRONG_PASSWORD],
      [null, STRONG_PASSWORD],
    ]);
    verify.mockRestore();
  });

  it('locks an ACTIVE user after five failures', async () => {
    const user = await newUser();
    for (let attempt = 0; attempt < 5; attempt++) {
      await request(app.getHttpServer())
        .post('/v1/staff/auth/login')
        .send({ email: user.email, password: 'Wrong-Staff-Password-227!' })
        .expect(401);
    }
    const row = await prisma.user.findUnique({
      where: { id: user.id },
      select: { failedLoginCount: true, lockedUntil: true },
    });
    expect(row?.failedLoginCount).toBe(5);
    expect(row?.lockedUntil?.getTime()).toBeGreaterThan(Date.now());
  });

  it('atomically counts only the five failed logins before parallel excess attempts are locked', async () => {
    const user = await newUser();
    const responses = await Promise.all(
      Array.from({ length: 20 }, () =>
        request(app.getHttpServer())
          .post('/v1/staff/auth/login')
          .send({ email: user.email, password: 'Wrong-Staff-Password-227!' }),
      ),
    );

    expect(responses).toHaveLength(20);
    for (const response of responses) {
      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe('INVALID_CREDENTIALS');
    }
    const row = await prisma.user.findUnique({
      where: { id: user.id },
      select: { failedLoginCount: true, lockedUntil: true },
    });
    // Only the first threshold of failures can increment; later attempts observe the lock.
    expect(row?.failedLoginCount).toBe(5);
    expect(row?.lockedUntil?.getTime()).toBeGreaterThan(Date.now());
  });

  it('escalates the lock duration to two minutes at the next failure threshold', async () => {
    const user = await newUser();
    const expiredLock = new Date('2000-01-01T00:00:00.000Z');
    await prisma.user.update({
      where: { id: user.id },
      data: { failedLoginCount: 4, lockedUntil: expiredLock },
    });

    const before = Date.now();
    await request(app.getHttpServer())
      .post('/v1/staff/auth/login')
      .send({ email: user.email, password: 'Wrong-Staff-Password-227!' })
      .expect(401);
    let savedUser = await prisma.user.findUnique({
      where: { id: user.id },
      select: { failedLoginCount: true, lockedUntil: true },
    });
    expect(savedUser?.failedLoginCount).toBe(5);
    expect(savedUser?.lockedUntil?.getTime()).toBeGreaterThanOrEqual(before + 60_000);
    expect(savedUser?.lockedUntil?.getTime()).toBeLessThanOrEqual(Date.now() + 60_000);

    // Move the first lock well into the past before exercising the next five sequential failures.
    await prisma.user.update({ where: { id: user.id }, data: { lockedUntil: expiredLock } });
    for (const expectedCount of [6, 7, 8, 9]) {
      await request(app.getHttpServer())
        .post('/v1/staff/auth/login')
        .send({ email: user.email, password: 'Wrong-Staff-Password-227!' })
        .expect(401);
      savedUser = await prisma.user.findUnique({
        where: { id: user.id },
        select: { failedLoginCount: true, lockedUntil: true },
      });
      expect(savedUser?.failedLoginCount).toBe(expectedCount);
      expect(savedUser?.lockedUntil?.getTime()).toBe(expiredLock.getTime());
    }

    const escalationStartedAt = Date.now();
    await request(app.getHttpServer())
      .post('/v1/staff/auth/login')
      .send({ email: user.email, password: 'Wrong-Staff-Password-227!' })
      .expect(401);
    const escalationResponseAt = Date.now();
    savedUser = await prisma.user.findUnique({
      where: { id: user.id },
      select: { failedLoginCount: true, lockedUntil: true },
    });
    expect(savedUser?.failedLoginCount).toBe(10);
    expect(savedUser?.lockedUntil?.getTime()).toBeGreaterThanOrEqual(escalationStartedAt + 120_000);
    expect(savedUser?.lockedUntil?.getTime()).toBeLessThanOrEqual(escalationResponseAt + 120_000);
  });

  it('refreshes, logs out malformed and unknown refresh tokens with 204, and returns 204 for known logout', async () => {
    const user = await newUser();
    const login = await request(app.getHttpServer())
      .post('/v1/staff/auth/login')
      .send({ email: user.email, password: STRONG_PASSWORD })
      .expect(200);
    const refreshed = await request(app.getHttpServer())
      .post('/v1/staff/auth/refresh')
      .send({ refreshToken: login.body.refreshToken })
      .expect(200);
    expect(refreshed.body.refreshToken).not.toBe(login.body.refreshToken);
    await request(app.getHttpServer())
      .post('/v1/staff/auth/refresh')
      .send({ refreshToken: 'malformed' })
      .expect(401)
      .expect(({ body }) => expect(body.error.code).toBe('INVALID_REFRESH_TOKEN'));
    await request(app.getHttpServer())
      .post('/v1/staff/auth/logout')
      .send({ refreshToken: 'malformed' })
      .expect(204);
    await request(app.getHttpServer())
      .post('/v1/staff/auth/logout')
      .send({ refreshToken: `rt_${'x'.repeat(32)}` })
      .expect(204);
    await request(app.getHttpServer())
      .post('/v1/staff/auth/logout')
      .send({ refreshToken: refreshed.body.refreshToken })
      .expect(204);
  });

  it('rejects the same access token immediately after staff logout revokes its session family', async () => {
    const store = await newStore();
    const user = await newUser({ store });
    const login = await request(app.getHttpServer())
      .post('/v1/staff/auth/login')
      .send({ email: user.email, password: STRONG_PASSWORD })
      .expect(200);

    await request(app.getHttpServer())
      .get('/v1/staff/example')
      .set('Authorization', `Bearer ${login.body.accessToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .post('/v1/staff/auth/logout')
      .send({ refreshToken: login.body.refreshToken })
      .expect(204);
    await request(app.getHttpServer())
      .get('/v1/staff/example')
      .set('Authorization', `Bearer ${login.body.accessToken}`)
      .expect(401);
  });

  it('returns the same invalid-refresh error for unknown, revoked and expired refresh tokens', async () => {
    const user = await newUser();
    const login = await request(app.getHttpServer())
      .post('/v1/staff/auth/login')
      .send({ email: user.email, password: STRONG_PASSWORD })
      .expect(200);
    const claims = await app.get(AccessTokenService).verifyStaffAccessToken(login.body.accessToken);
    const expired = await sessions.create(user.id, null);
    const expiredClaims = await app
      .get(AccessTokenService)
      .verifyStaffAccessToken(expired.accessToken);
    await prisma.staffSession.update({
      where: { id: claims.sid },
      data: { revokedAt: new Date() },
    });
    await prisma.staffSession.update({
      where: { id: expiredClaims.sid },
      data: { createdAt: new Date(Date.now() - 120_000), expiresAt: new Date(Date.now() - 60_000) },
    });
    const responses = await Promise.all([
      request(app.getHttpServer()).post('/v1/staff/auth/refresh').send({ refreshToken: 'bad' }),
      request(app.getHttpServer())
        .post('/v1/staff/auth/refresh')
        .send({ refreshToken: `rt_${'z'.repeat(32)}` }),
      request(app.getHttpServer())
        .post('/v1/staff/auth/refresh')
        .send({ refreshToken: login.body.refreshToken }),
      request(app.getHttpServer())
        .post('/v1/staff/auth/refresh')
        .send({ refreshToken: expired.refreshToken }),
    ]);
    for (const response of responses) {
      expect(response.status).toBe(401);
      expect(response.body.error.code).toBe('INVALID_REFRESH_TOKEN');
      expect(response.body.error.message).toBe(responses[0]?.body.error.message);
    }
  });

  it('switches to a member store and rejects a non-member store', async () => {
    const first = await newStore();
    const second = await newStore();
    const outsider = await newStore();
    const user = await newUser({ store: first });
    await prisma.membership.create({
      data: { userId: user.id, storeId: second.id, role: 'ADMIN' },
    });
    const login = await request(app.getHttpServer())
      .post('/v1/staff/auth/login')
      .send({ email: user.email, password: STRONG_PASSWORD })
      .expect(200);
    const switched = await request(app.getHttpServer())
      .post('/v1/staff/auth/switch-store')
      .set('Authorization', `Bearer ${login.body.accessToken}`)
      .send({ storeId: second.id })
      .expect(200);
    expect(switched.body.activeStore).toMatchObject({ id: second.id, status: 'ACTIVE' });
    await request(app.getHttpServer())
      .post('/v1/staff/auth/switch-store')
      .set('Authorization', `Bearer ${switched.body.accessToken}`)
      .send({ storeId: outsider.id })
      .expect(401);
  });

  it('refuses to switch to a SUSPENDED store', async () => {
    const current = await newStore();
    const suspended = await newStore();
    await prisma.store.update({ where: { id: suspended.id }, data: { status: 'SUSPENDED' } });
    const user = await newUser({ store: current });
    await prisma.membership.create({
      data: { userId: user.id, storeId: suspended.id, role: 'ADMIN' },
    });
    const login = await request(app.getHttpServer())
      .post('/v1/staff/auth/login')
      .send({ email: user.email, password: STRONG_PASSWORD })
      .expect(200);
    await request(app.getHttpServer())
      .post('/v1/staff/auth/switch-store')
      .set('Authorization', `Bearer ${login.body.accessToken}`)
      .send({ storeId: suspended.id })
      .expect(401);
  });

  it('rejects an old access token after a previous switch-store', async () => {
    const first = await newStore();
    const second = await newStore();
    const user = await newUser({ store: first });
    await prisma.membership.create({
      data: { userId: user.id, storeId: second.id, role: 'ADMIN' },
    });
    const login = await request(app.getHttpServer())
      .post('/v1/staff/auth/login')
      .send({ email: user.email, password: STRONG_PASSWORD })
      .expect(200);
    const switched = await request(app.getHttpServer())
      .post('/v1/staff/auth/switch-store')
      .set('Authorization', `Bearer ${login.body.accessToken}`)
      .send({ storeId: second.id })
      .expect(200);
    await request(app.getHttpServer())
      .post('/v1/staff/auth/switch-store')
      .set('Authorization', `Bearer ${login.body.accessToken}`)
      .send({ storeId: first.id })
      .expect(401);
    await request(app.getHttpServer())
      .get('/v1/staff/auth/me')
      .set('Authorization', `Bearer ${switched.body.accessToken}`)
      .expect(200)
      .expect(({ body }) => expect(body.activeStore.id).toBe(second.id));
  });

  it('returns live staff profile, memberships, active store and permissions from /me', async () => {
    const store = await newStore();
    const user = await newUser({ store });
    const login = await request(app.getHttpServer())
      .post('/v1/staff/auth/login')
      .send({ email: user.email, password: STRONG_PASSWORD })
      .expect(200);
    await request(app.getHttpServer())
      .get('/v1/staff/auth/me')
      .set('Authorization', `Bearer ${login.body.accessToken}`)
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          user: { id: user.id, email: user.email },
          activeStore: { id: store.id },
          role: 'OWNER',
        });
        expect(body.permissions).toContain('orders.refund');
        expect(body.memberships[0].storeStatus).toBe('ACTIVE');
      });
  });

  it('returns no active store, role or permissions from /me for an unscoped user', async () => {
    const user = await newUser();
    const login = await request(app.getHttpServer())
      .post('/v1/staff/auth/login')
      .send({ email: user.email, password: STRONG_PASSWORD })
      .expect(200);
    await request(app.getHttpServer())
      .get('/v1/staff/auth/me')
      .set('Authorization', `Bearer ${login.body.accessToken}`)
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({ activeStore: null, role: null, permissions: [] });
      });
  });

  it('returns a downgraded live membership role and permissions from /me', async () => {
    const store = await newStore();
    const user = await newUser({ store });
    const login = await request(app.getHttpServer())
      .post('/v1/staff/auth/login')
      .send({ email: user.email, password: STRONG_PASSWORD })
      .expect(200);
    await prisma.membership.update({
      where: { userId_storeId: { userId: user.id, storeId: store.id } },
      data: { role: 'STAFF' },
    });
    await request(app.getHttpServer())
      .get('/v1/staff/auth/me')
      .set('Authorization', `Bearer ${login.body.accessToken}`)
      .expect(200)
      .expect(({ body }) => {
        expect(body.role).toBe('STAFF');
        expect(body.permissions).toEqual(['catalog.manage', 'orders.fulfil']);
      });
  });

  it('returns a suspended active store in /me while allowing store switching', async () => {
    const store = await newStore();
    const user = await newUser({ store });
    const login = await request(app.getHttpServer())
      .post('/v1/staff/auth/login')
      .send({ email: user.email, password: STRONG_PASSWORD })
      .expect(200);
    await prisma.store.update({ where: { id: store.id }, data: { status: 'SUSPENDED' } });
    await request(app.getHttpServer())
      .get('/v1/staff/auth/me')
      .set('Authorization', `Bearer ${login.body.accessToken}`)
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          activeStore: { id: store.id, status: 'SUSPENDED' },
          role: 'OWNER',
        });
      });
  });

  describe('dedicated staff throttle app', () => {
    beforeAll(async () => {
      const throttleSettings = validateEnvironment({
        ...app.get(AppConfigService).settings,
        STAFF_AUTH_RATE_LIMIT_MAX: undefined,
      });
      const throttleConfig = { settings: throttleSettings } as AppConfigService;
      const testOptions: CreateTestAppOptions = {
        overrides: [{ token: AppConfigService, value: throttleConfig }],
      };
      throttleApp = await createTestAppForSuite(testOptions);
      const options = throttleApp.get<ThrottlerModuleOptions>(getOptionsToken());
      const staffLogin = Array.isArray(options)
        ? options.find(({ name }) => name === 'staffLogin')
        : options.throttlers.find(({ name }) => name === 'staffLogin');
      expect(throttleSettings.STAFF_AUTH_RATE_LIMIT_MAX).toBe(5);
      expect((staffLogin?.limit as () => number)()).toBe(5);
      expect((staffLogin?.ttl as () => number)()).toBe(60_000);
    });
    afterAll(async () => {
      if (throttleApp) await closeTestAppForSuite(throttleApp);
    });

    it('shares the login bucket across email casing and whitespace, separates refresh, and limits the sixth login', async () => {
      const email = uniqueStaffEmail();
      for (let attempt = 0; attempt < 5; attempt++) {
        const variant = attempt % 2 ? email.toUpperCase() : ` ${email} `;
        await request(throttleApp.getHttpServer())
          .post('/v1/staff/auth/login')
          .send({ email: variant, password: STRONG_PASSWORD })
          .expect(401);
      }
      await request(throttleApp.getHttpServer())
        .post('/v1/staff/auth/refresh')
        .send({ refreshToken: `rt_${'r'.repeat(32)}` })
        .expect(401);
      await request(throttleApp.getHttpServer())
        .post('/v1/staff/auth/login')
        .send({ email, password: STRONG_PASSWORD })
        .expect(429);
    });

    it('counts malformed login bodies in the shared invalid-email bucket without crashing', async () => {
      for (let attempt = 0; attempt < 5; attempt++) {
        await request(throttleApp.getHttpServer())
          .post('/v1/staff/auth/login')
          .send({ password: STRONG_PASSWORD })
          .expect(400);
      }
      await request(throttleApp.getHttpServer())
        .post('/v1/staff/auth/login')
        .send({ password: STRONG_PASSWORD })
        .expect(429);
    });

    it('keeps customer and staff auth counters independent', async () => {
      const store = await newStore();
      const email = uniqueStaffEmail();
      for (let attempt = 0; attempt < 5; attempt++) {
        await request(throttleApp.getHttpServer())
          .post('/v1/staff/auth/login')
          .send({ email, password: STRONG_PASSWORD })
          .expect(401);
      }
      const customerResponse = await request(throttleApp.getHttpServer())
        .post('/v1/customer/auth/login')
        .set('X-Store-Key', store.key)
        .send({ email, password: STRONG_PASSWORD });
      expect(customerResponse.status).not.toBe(429);
    });
  });

  it('returns an unscoped platform login when the platform admin has no memberships', async () => {
    const user = await newUser({ platform: true });
    const login = await request(app.getHttpServer())
      .post('/v1/staff/auth/login')
      .send({ email: user.email, password: STRONG_PASSWORD })
      .expect(200);
    expect(login.body.activeStoreId).toBeNull();
    await expect(
      app.get(AccessTokenService).verifyStaffAccessToken(login.body.accessToken),
    ).resolves.toMatchObject({ platform: true, role: null, storeId: null });
  });

  it('logs in a platform admin with one membership using a null role claim', async () => {
    const store = await newStore();
    const user = await newUser({ store, platform: true });
    const login = await request(app.getHttpServer())
      .post('/v1/staff/auth/login')
      .send({ email: user.email, password: STRONG_PASSWORD })
      .expect(200);
    expect(login.body.activeStoreId).toBe(store.id);
    await expect(
      app.get(AccessTokenService).verifyStaffAccessToken(login.body.accessToken),
    ).resolves.toMatchObject({ platform: true, role: null, storeId: store.id });
  });

  it('lets a platform admin without membership switch to an ACTIVE store with a null role claim', async () => {
    const store = await newStore();
    const user = await newUser({ platform: true });
    const login = await request(app.getHttpServer())
      .post('/v1/staff/auth/login')
      .send({ email: user.email, password: STRONG_PASSWORD })
      .expect(200);
    const switched = await request(app.getHttpServer())
      .post('/v1/staff/auth/switch-store')
      .set('Authorization', `Bearer ${login.body.accessToken}`)
      .send({ storeId: store.id })
      .expect(200);
    const retainedIndex = stores.findIndex((entry) => entry.id === store.id);
    if (retainedIndex >= 0) stores.splice(retainedIndex, 1);
    expect(switched.body.activeStore.id).toBe(store.id);
    await expect(
      app.get(AccessTokenService).verifyStaffAccessToken(switched.body.accessToken),
    ).resolves.toMatchObject({ platform: true, role: null, storeId: store.id });
    await expect(
      prisma.auditLog.count({
        where: { action: 'PLATFORM_ADMIN_STORE_ACCESS', actorUserId: user.id, storeId: store.id },
      }),
    ).resolves.toBe(1);
  });

  it('rejects unknown DTO properties on login', async () => {
    const email = uniqueStaffEmail();
    const response = await request(app.getHttpServer())
      .post('/v1/staff/auth/login')
      .send({ email, password: STRONG_PASSWORD, extra: true });
    expectValidationError(response, { path: 'extra', messageIncludes: 'extra' });
    expectNoSubmittedSecrets(response.body, [email, STRONG_PASSWORD]);
  });

  it('rejects unknown DTO properties on refresh', async () => {
    const secret = 'refresh-secret-sentinel';
    const response = await request(app.getHttpServer())
      .post('/v1/staff/auth/refresh')
      .send({ refreshToken: secret, extra: 'refresh-extra-sentinel' });
    expectValidationError(response, { path: 'extra', messageIncludes: 'extra' });
    expectNoSubmittedSecrets(response.body, [secret, 'refresh-extra-sentinel']);
  });

  it('rejects unknown DTO properties on logout', async () => {
    const secret = 'logout-secret-sentinel';
    const response = await request(app.getHttpServer())
      .post('/v1/staff/auth/logout')
      .send({ refreshToken: secret, extra: 'logout-extra-sentinel' });
    expectValidationError(response, { path: 'extra', messageIncludes: 'extra' });
    expectNoSubmittedSecrets(response.body, [secret, 'logout-extra-sentinel']);
  });

  it('rejects unknown DTO properties on switch-store after authenticating the live staff session', async () => {
    const user = await newUser();
    const pair = await sessions.create(user.id, null);
    const extraSecret = 'switch-extra-secret-sentinel';
    const response = await request(app.getHttpServer())
      .post('/v1/staff/auth/switch-store')
      .set('Authorization', `Bearer ${pair.accessToken}`)
      .send({ storeId: randomUUID(), extra: extraSecret });
    expectValidationError(response, { path: 'extra', messageIncludes: 'extra' });
    expectNoSubmittedSecrets(response.body, [pair.accessToken, extraSecret]);
  });

  it('rejects a missing login password', async () => {
    const email = uniqueStaffEmail();
    const response = await request(app.getHttpServer())
      .post('/v1/staff/auth/login')
      .send({ email });
    expectValidationError(response, { path: 'password', messageIncludes: 'Invalid input' });
    expectNoSubmittedSecrets(response.body, [email]);
  });

  it('rejects a non-UUID switch-store id after authenticating the live staff session', async () => {
    const user = await newUser();
    const pair = await sessions.create(user.id, null);
    const secret = 'not-a-uuid-secret';
    const response = await request(app.getHttpServer())
      .post('/v1/staff/auth/switch-store')
      .set('Authorization', `Bearer ${pair.accessToken}`)
      .send({ storeId: secret });
    expectValidationError(response, { path: 'storeId', messageIncludes: 'UUID' });
    expectNoSubmittedSecrets(response.body, [pair.accessToken, secret]);
  });

  it('ignores an unexpected /me query parameter', async () => {
    const user = await newUser();
    const pair = await sessions.create(user.id, null);
    await request(app.getHttpServer())
      .get('/v1/staff/auth/me')
      .set('Authorization', `Bearer ${pair.accessToken}`)
      .query({ unexpected: 'value' })
      .expect(200);
  });
});
