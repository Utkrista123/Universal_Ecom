import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { PrismaService } from '../../src/infra/database/prisma.service.js';
import {
  cleanupAuthStores,
  createAuthStoreFixture,
  expectSharedError,
  registerCustomer,
  STRONG_PASSWORD,
  uniqueEmail,
  type AuthStoreFixture,
} from './auth-fixtures.js';
import { startAuthTestApplication, type AuthTestApplication } from './auth-e2e-setup.js';

describe('customer auth rate limit e2e', () => {
  vi.setConfig({ testTimeout: 20_000 });
  let running: AuthTestApplication | undefined;
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let stores: AuthStoreFixture[];
  const oldEnvironment = new Map<string, string | undefined>();

  beforeAll(() => {
    for (const [name, value] of Object.entries({
      AUTH_RATE_LIMIT_MAX: '3',
      AUTH_RATE_LIMIT_TTL_SECONDS: '60',
    })) {
      oldEnvironment.set(name, process.env[name]);
      process.env[name] = value;
    }
  });
  beforeEach(async () => {
    running = await startAuthTestApplication();
    app = running.app;
    prisma = running.prisma;
    stores = [];
  });
  afterEach(async () => {
    await cleanupAuthStores(prisma, stores);
    await running?.close();
    running = undefined;
  });
  afterAll(() => {
    for (const [name, value] of oldEnvironment) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it.each(['valid store key', 'garbage store key'] as const)(
    'limits the fourth login attempt with a %s',
    async (keyKind) => {
      const store = await createAuthStoreFixture(prisma);
      stores.push(store);
      const registered = await registerCustomer(app, store, { email: uniqueEmail() }).expect(201);
      let key = 'pk_' + 'z'.repeat(32);
      if (keyKind === 'valid store key') key = store.key;
      for (let attempt = 0; attempt < 3; attempt++) {
        const response = await request(app.getHttpServer())
          .post('/v1/customer/auth/login')
          .set('X-Store-Key', key)
          .send({
            email: registered.body.customer.email,
            password: 'Wrong-Rate-Limit-Password-77!',
          });
        expect(response.status).toBe(401);
        expect(response.body.error.code).toBe(
          keyKind === 'valid store key' ? 'INVALID_CREDENTIALS' : 'INVALID_STORE_KEY',
        );
      }
      const limited = await request(app.getHttpServer())
        .post('/v1/customer/auth/login')
        .set('X-Store-Key', key)
        .send({ email: registered.body.customer.email, password: 'Wrong-Rate-Limit-Password-77!' })
        .expect(429);
      expectSharedError(limited.body, 'RATE_LIMITED', 'Too many requests. Please try again later.');
      expect(limited.headers['retry-after']).toBeDefined();
    },
  );

  it('leaves health endpoints and /me outside the dedicated auth limit', async () => {
    const store = await createAuthStoreFixture(prisma);
    stores.push(store);
    const registered = await registerCustomer(app, store, { email: uniqueEmail() }).expect(201);
    for (let attempt = 0; attempt < 4; attempt++) {
      const response = await request(app.getHttpServer())
        .post('/v1/customer/auth/login')
        .set('X-Store-Key', store.key)
        .send({ email: uniqueEmail(), password: STRONG_PASSWORD });
      if (attempt < 3) expect(response.status).toBe(401);
      else expect(response.status).toBe(429);
    }
    await request(app.getHttpServer()).get('/v1/health/live').expect(200);
    await request(app.getHttpServer()).get('/v1/health/ready').expect(200);
    await request(app.getHttpServer())
      .get('/v1/customer/me')
      .set('X-Store-Key', store.key)
      .set('Authorization', `Bearer ${registered.body.accessToken}`)
      .expect(200);
  });
});
