import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { PrismaService } from '../../src/infra/database/prisma.service.js';
import {
  cleanupAuthStores,
  createAuthStoreFixture,
  expectSharedError,
  meRequest,
  registerCustomer,
  STRONG_PASSWORD,
  uniqueEmail,
  uniqueMarker,
  type AuthStoreFixture,
} from './auth-fixtures.js';
import { startAuthTestApplication } from './auth-e2e-setup.js';

describe('customer register and login e2e', () => {
  vi.setConfig({ testTimeout: 20_000 });
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let close: (() => Promise<void>) | undefined;
  const oldEnvironment = new Map<string, string | undefined>();

  beforeAll(async () => {
    for (const [name, value] of Object.entries({
      LOGIN_MAX_FAILED_ATTEMPTS: '3',
      LOGIN_LOCK_MINUTES: '15',
    })) {
      oldEnvironment.set(name, process.env[name]);
      process.env[name] = value;
    }
    const started = await startAuthTestApplication();
    app = started.app;
    prisma = started.prisma;
    close = started.close;
  });

  afterAll(async () => {
    await close?.();
    for (const [name, value] of oldEnvironment) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it('registers, returns tokens, and serves the authenticated profile without private fields', async () => {
    const stores: AuthStoreFixture[] = [];
    try {
      const store = await createAuthStoreFixture(prisma);
      stores.push(store);
      const registered = await registerCustomer(app, store, { email: uniqueEmail() }).expect(201);
      expect(registered.body).toMatchObject({
        tokenType: 'Bearer',
        accessTokenExpiresAt: expect.any(String),
        refreshTokenExpiresAt: expect.any(String),
        customer: { id: expect.any(String), email: expect.any(String), name: expect.any(String) },
      });
      expect(typeof registered.body.accessToken).toBe('string');
      expect(typeof registered.body.refreshToken).toBe('string');
      const stored = await prisma.customer.findUnique({
        where: { id: registered.body.customer.id },
        select: { passwordHash: true },
      });
      expect(stored?.passwordHash.startsWith('$argon2id$')).toBe(true);

      const profile = await meRequest(app, store, registered.body.accessToken).expect(200);
      expect(profile.body).toMatchObject({
        id: registered.body.customer.id,
        email: registered.body.customer.email,
        name: registered.body.customer.name,
        phone: null,
      });
      const serialized = JSON.stringify({ registration: registered.body, profile: profile.body });
      expect(
        ['password_hash', 'token_hash', 'failed_login_count'].some((key) =>
          serialized.includes(key),
        ),
      ).toBe(false);
    } finally {
      await cleanupAuthStores(prisma, stores);
    }
  });

  it('normalizes a padded mixed-case registration email and logs in with different casing', async () => {
    const stores: AuthStoreFixture[] = [];
    try {
      const store = await createAuthStoreFixture(prisma);
      stores.push(store);
      const email = uniqueEmail();
      const registered = await registerCustomer(app, store, {
        email: `  ${email.toUpperCase()}  `,
      }).expect(201);
      expect(registered.body.customer.email).toBe(email);
      const login = await request(app.getHttpServer())
        .post('/v1/customer/auth/login')
        .set('X-Store-Key', store.key)
        .send({ email: email.toUpperCase(), password: STRONG_PASSWORD })
        .expect(200);
      expect(login.body.customer.email).toBe(email);
    } finally {
      await cleanupAuthStores(prisma, stores);
    }
  });

  it('rejects a duplicate email in one store without creating rows and permits that email in another store', async () => {
    const stores: AuthStoreFixture[] = [];
    try {
      const storeA = await createAuthStoreFixture(prisma);
      stores.push(storeA);
      const storeB = await createAuthStoreFixture(prisma);
      stores.push(storeB);
      const email = uniqueEmail();
      const first = await registerCustomer(app, storeA, {
        email,
        name: `A ${uniqueMarker()}`,
      }).expect(201);
      const beforeCustomers = await prisma.customer.count({ where: { storeId: storeA.id } });
      const beforeSessions = await prisma.customerSession.count({ where: { storeId: storeA.id } });
      const duplicate = await registerCustomer(app, storeA, { email }).expect(409);
      expectSharedError(
        duplicate.body,
        'EMAIL_ALREADY_REGISTERED',
        'An account with this email already exists.',
      );
      expect(await prisma.customer.count({ where: { storeId: storeA.id } })).toBe(beforeCustomers);
      expect(await prisma.customerSession.count({ where: { storeId: storeA.id } })).toBe(
        beforeSessions,
      );

      const second = await registerCustomer(app, storeB, {
        email,
        name: `B ${uniqueMarker()}`,
      }).expect(201);
      const profileA = await meRequest(app, storeA, first.body.accessToken).expect(200);
      const profileB = await meRequest(app, storeB, second.body.accessToken).expect(200);
      expect(profileA.body.id).toBe(first.body.customer.id);
      expect(profileB.body.id).toBe(second.body.customer.id);
      expect(profileA.body.name).not.toBe(profileB.body.name);
    } finally {
      await cleanupAuthStores(prisma, stores);
    }
  });

  it.each([
    ['weak password', { email: uniqueEmail(), password: 'password1234', name: 'Valid Name' }],
    [
      'nine character password',
      { email: uniqueEmail(), password: '123456789', name: 'Valid Name' },
    ],
    [
      'password equal to email',
      { email: 't-equal@example.test', password: 't-equal@example.test', name: 'Valid Name' },
    ],
    [
      'storeId field',
      { email: uniqueEmail(), password: STRONG_PASSWORD, name: 'Valid Name', storeId: 'forged' },
    ],
    [
      'store_id field',
      { email: uniqueEmail(), password: STRONG_PASSWORD, name: 'Valid Name', store_id: 'forged' },
    ],
    [
      'role field',
      { email: uniqueEmail(), password: STRONG_PASSWORD, name: 'Valid Name', role: 'ADMIN' },
    ],
    [
      'status field',
      { email: uniqueEmail(), password: STRONG_PASSWORD, name: 'Valid Name', status: 'ACTIVE' },
    ],
    [
      'missing name',
      {
        email: uniqueEmail(),
        password: 'Sentinel-Password-Missing-Name-927!',
      },
    ],
    ['missing password', { email: uniqueEmail(), name: 'Sentinel Name Missing Password' }],
    [
      'missing email',
      { password: 'Sentinel-Password-Missing-Email-927!', name: 'Sentinel Name Missing Email' },
    ],
    ['missing all fields', {}],
    ['invalid email', { email: 'not-an-email', password: STRONG_PASSWORD, name: 'Valid Name' }],
    ['overlong name', { email: uniqueEmail(), password: STRONG_PASSWORD, name: 'N'.repeat(101) }],
  ] as const)('rejects registration with %s', async (_case, input) => {
    const stores: AuthStoreFixture[] = [];
    try {
      const store = await createAuthStoreFixture(prisma);
      stores.push(store);
      const response = await request(app.getHttpServer())
        .post('/v1/customer/auth/register')
        .set('X-Store-Key', store.key)
        .send(input)
        .expect(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(response.body.error.details.length).toBeGreaterThan(0);
      const bodyText = JSON.stringify(response.body);
      const submittedValues = Object.values(input).filter(
        (value): value is string => typeof value === 'string',
      );
      expect(submittedValues.some((value) => bodyText.includes(value))).toBe(false);
      expect(response.body.error.details).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ path: expect.any(String), message: expect.any(String) }),
        ]),
      );
      for (const detail of response.body.error.details as Array<Record<string, unknown>>) {
        expect(Object.keys(detail).sort()).toEqual(['message', 'path']);
      }
    } finally {
      await cleanupAuthStores(prisma, stores);
    }
  });

  it.each(['unknown email', 'wrong password', 'disabled account', 'locked account'] as const)(
    'returns the same login error for %s',
    async (failureCase) => {
      const stores: AuthStoreFixture[] = [];
      try {
        const store = await createAuthStoreFixture(prisma);
        stores.push(store);
        const email = uniqueEmail();
        const registered = await registerCustomer(app, store, { email }).expect(201);
        if (failureCase === 'disabled account') {
          await prisma.customer.update({
            where: { id: registered.body.customer.id },
            data: { status: 'DISABLED' },
          });
        }
        if (failureCase === 'locked account') {
          await prisma.customer.update({
            where: { id: registered.body.customer.id },
            data: { lockedUntil: new Date(Date.now() + 60_000) },
          });
        }
        const response = await request(app.getHttpServer())
          .post('/v1/customer/auth/login')
          .set('X-Store-Key', store.key)
          .send({
            email: failureCase === 'unknown email' ? uniqueEmail() : email,
            password: failureCase === 'wrong password' ? 'Different-Password-77!' : STRONG_PASSWORD,
          })
          .expect(401);
        expectSharedError(
          response.body,
          'INVALID_CREDENTIALS',
          'The email or password is not correct.',
        );
      } finally {
        await cleanupAuthStores(prisma, stores);
      }
    },
  );

  it('locks after three failed passwords, does not extend the lock, and resets state after unlock', async () => {
    const stores: AuthStoreFixture[] = [];
    try {
      const store = await createAuthStoreFixture(prisma);
      stores.push(store);
      const email = uniqueEmail();
      const registered = await registerCustomer(app, store, { email }).expect(201);
      for (let attempt = 0; attempt < 3; attempt++) {
        await request(app.getHttpServer())
          .post('/v1/customer/auth/login')
          .set('X-Store-Key', store.key)
          .send({ email, password: 'Wrong-Password-77!' })
          .expect(401);
      }
      const customerId = registered.body.customer.id as string;
      const lockedCustomer = await prisma.customer.findUniqueOrThrow({ where: { id: customerId } });
      expect(lockedCustomer.failedLoginCount).toBe(3);
      expect(lockedCustomer.lockedUntil?.getTime()).toBeGreaterThan(Date.now());
      const lockTime = lockedCustomer.lockedUntil?.getTime();

      const correctWhileLocked = await request(app.getHttpServer())
        .post('/v1/customer/auth/login')
        .set('X-Store-Key', store.key)
        .send({ email, password: STRONG_PASSWORD })
        .expect(401);
      expectSharedError(
        correctWhileLocked.body,
        'INVALID_CREDENTIALS',
        'The email or password is not correct.',
      );
      await request(app.getHttpServer())
        .post('/v1/customer/auth/login')
        .set('X-Store-Key', store.key)
        .send({ email, password: 'Another-Wrong-Password-88!' })
        .expect(401);
      const stillLocked = await prisma.customer.findUniqueOrThrow({ where: { id: customerId } });
      expect(stillLocked.lockedUntil?.getTime()).toBe(lockTime);

      await prisma.customer.update({
        where: { id: customerId },
        data: { lockedUntil: new Date(Date.now() - 1000) },
      });
      const login = await request(app.getHttpServer())
        .post('/v1/customer/auth/login')
        .set('X-Store-Key', store.key)
        .send({ email, password: STRONG_PASSWORD })
        .expect(200);
      expect(typeof login.body.accessToken).toBe('string');
      const unlocked = await prisma.customer.findUniqueOrThrow({ where: { id: customerId } });
      expect(unlocked.failedLoginCount).toBe(0);
      expect(unlocked.lockedUntil).toBeNull();
      expect(unlocked.lastLoginAt).toBeInstanceOf(Date);
    } finally {
      await cleanupAuthStores(prisma, stores);
    }
  });
});
