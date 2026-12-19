import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { decodeJwt } from 'jose';
import request from 'supertest';
import type { PrismaService } from '../../src/infra/database/prisma.service.js';
import { AccessTokenService } from '../../src/common/auth/access-token.service.js';
import {
  cleanupCustomerRouteSetup,
  type CustomerRouteSetup,
} from '../support/customer-route-fixtures.js';
import {
  CUSTOMER_ROUTE_PASSWORD,
  createCustomerRouteSetup,
} from '../support/customer-route-fixtures.js';

describe('parallel customer tenant isolation', () => {
  vi.setConfig({ testTimeout: 60_000 });
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let setup: CustomerRouteSetup;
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
    setup = await createCustomerRouteSetup(app, prisma);
  });

  afterAll(async () => {
    if (setup) await cleanupCustomerRouteSetup(prisma, setup);
    const { closeTestApp } = await import('../support/create-test-app.js');
    await closeTestApp(app);
    for (const [key, value] of oldEnvironment) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('keeps 40 parallel logins, 40 profiles and 20 refreshes in their own stores', async () => {
    const loginPairs = await Promise.all(
      Array.from({ length: 40 }, (_, index) => {
        const store = index % 2 === 0 ? setup.storeA : setup.storeB;
        return request(app.getHttpServer())
          .post('/v1/customer/auth/login')
          .set('X-Store-Key', store.key)
          .send({ email: store.email, password: CUSTOMER_ROUTE_PASSWORD });
      }),
    );

    for (const [index, response] of loginPairs.entries()) {
      const store = index % 2 === 0 ? setup.storeA : setup.storeB;
      expect(response.status).toBe(200);
      expect(response.body.customer).toMatchObject({
        id: store.customerId,
        email: store.email,
        name: store.name,
      });
      expect(decodeJwt(response.body.accessToken).storeId).toBe(store.id);
      const claims = await app
        .get(AccessTokenService)
        .verifyCustomerAccessToken(response.body.accessToken);
      expect(claims.storeId).toBe(store.id);
      expect(claims.sub).toBe(store.customerId);
      const other = index % 2 === 0 ? setup.storeB : setup.storeA;
      const serialized = JSON.stringify(response.body);
      for (const marker of [
        other.id,
        other.slug,
        other.host,
        other.key,
        other.customerId,
        other.email,
        other.name,
      ]) {
        expect(serialized).not.toContain(marker);
      }
    }

    const profilePairs = await Promise.all(
      loginPairs.map((login, index) => {
        const store = index % 2 === 0 ? setup.storeA : setup.storeB;
        return request(app.getHttpServer())
          .get('/v1/customer/me')
          .set('X-Store-Key', store.key)
          .set('Authorization', `Bearer ${login.body.accessToken}`);
      }),
    );
    for (const [index, response] of profilePairs.entries()) {
      const store = index % 2 === 0 ? setup.storeA : setup.storeB;
      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        id: store.customerId,
        email: store.email,
        name: store.name,
      });
      const other = index % 2 === 0 ? setup.storeB : setup.storeA;
      for (const marker of [
        other.id,
        other.slug,
        other.host,
        other.key,
        other.customerId,
        other.email,
        other.name,
      ]) {
        expect(JSON.stringify(response.body)).not.toContain(marker);
      }
    }

    const refreshSources = loginPairs.filter((_pair, index) => index < 20);
    const refreshed = await Promise.all(
      refreshSources.map((login, index) => {
        const store = index % 2 === 0 ? setup.storeA : setup.storeB;
        return request(app.getHttpServer())
          .post('/v1/customer/auth/refresh')
          .set('X-Store-Key', store.key)
          .send({ refreshToken: login.body.refreshToken });
      }),
    );
    for (const [index, response] of refreshed.entries()) {
      const store = index % 2 === 0 ? setup.storeA : setup.storeB;
      expect(response.status).toBe(200);
      expect(response.body.customer).toMatchObject({
        id: store.customerId,
        email: store.email,
        name: store.name,
      });
      const other = index % 2 === 0 ? setup.storeB : setup.storeA;
      for (const marker of [
        other.id,
        other.slug,
        other.host,
        other.key,
        other.customerId,
        other.email,
        other.name,
      ]) {
        expect(JSON.stringify(response.body)).not.toContain(marker);
      }
      expect(decodeJwt(response.body.accessToken).storeId).toBe(store.id);
      expect(
        (await app.get(AccessTokenService).verifyCustomerAccessToken(response.body.accessToken))
          .storeId,
      ).toBe(store.id);
    }
  });
});
