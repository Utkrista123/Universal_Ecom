import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, closeTestApp } from '../support/create-test-app.js';
import { PrismaService } from '../../src/infra/database/prisma.service.js';
import { AccessTokenService } from '../../src/common/auth/access-token.service.js';
import { StaffSessionService } from '../../src/common/auth/staff-session.service.js';
import { TestSupportModule } from '../support/test-support.module.js';
import {
  createAuthStoreFixture,
  cleanupAuthStores,
  type AuthStoreFixture,
} from './auth-fixtures.js';

describe('staff example route (test database)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let sessions: StaffSessionService;
  let tokens: AccessTokenService;
  const users = new Set<string>();
  const stores: AuthStoreFixture[] = [];

  beforeAll(async () => {
    app = await createTestApp({ imports: [TestSupportModule] });
    prisma = app.get(PrismaService);
    sessions = app.get(StaffSessionService);
    tokens = app.get(AccessTokenService);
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
  afterAll(async () => app && closeTestApp(app));

  async function newStore(): Promise<AuthStoreFixture> {
    const store = await createAuthStoreFixture(prisma);
    stores.push(store);
    return store;
  }

  async function newUser(
    role?: 'OWNER' | 'ADMIN' | 'STAFF',
    store?: AuthStoreFixture,
    platform = false,
  ) {
    const user = await prisma.user.create({
      data: {
        id: randomUUID(),
        email: `staff-example-${randomUUID()}@example.test`,
        passwordHash: 'test-hash',
        name: 'Staff example test',
        isPlatformAdmin: platform,
      },
    });
    users.add(user.id);
    if (role && store)
      await prisma.membership.create({ data: { userId: user.id, storeId: store.id, role } });
    return user;
  }

  async function issue(userId: string, storeId: string | null) {
    const pair = await sessions.create(userId, storeId);
    return pair.accessToken;
  }

  it.each(['OWNER', 'ADMIN', 'STAFF'] as const)(
    'returns live %s staff context for its active store',
    async (role) => {
      const store = await newStore();
      const user = await newUser(role, store);
      const token = await issue(user.id, store.id);
      await request(app.getHttpServer())
        .get('/v1/staff/example')
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
        .expect(({ body }) =>
          expect(body).toEqual({ storeId: store.id, role, isPlatformAdmin: false }),
        );
    },
  );

  it('uses the downgraded live role and removes refund permission on the next request', async () => {
    const store = await newStore();
    const user = await newUser('OWNER', store);
    const token = await issue(user.id, store.id);
    await prisma.membership.update({
      where: { userId_storeId: { userId: user.id, storeId: store.id } },
      data: { role: 'STAFF' },
    });
    await request(app.getHttpServer())
      .get('/v1/staff/example')
      .set('Authorization', `Bearer ${token}`)
      .expect(200)
      .expect(({ body }) => expect(body.role).toBe('STAFF'));
    await request(app.getHttpServer())
      .get('/v1/_test/staff-refund')
      .set('Authorization', `Bearer ${token}`)
      .expect(403)
      .expect(({ body }) => expect(body.error.code).toBe('FORBIDDEN'));
  });

  it('returns null role and live platform flag for a platform admin', async () => {
    const store = await newStore();
    const user = await newUser(undefined, undefined, true);
    const token = await issue(user.id, store.id);
    await request(app.getHttpServer())
      .get('/v1/staff/example')
      .set('Authorization', `Bearer ${token}`)
      .expect(200)
      .expect(({ body }) =>
        expect(body).toEqual({ storeId: store.id, role: null, isPlatformAdmin: true }),
      );
  });

  it('rejects a null-store token with NO_ACTIVE_STORE', async () => {
    const user = await newUser();
    const token = await issue(user.id, null);
    await request(app.getHttpServer())
      .get('/v1/staff/example')
      .set('Authorization', `Bearer ${token}`)
      .expect(403)
      .expect(({ body }) => expect(body.error.code).toBe('NO_ACTIVE_STORE'));
  });

  it('ignores Store B key, query and body store identifiers for a Store A staff token', async () => {
    const storeA = await newStore();
    const storeB = await newStore();
    const user = await newUser('OWNER', storeA);
    const token = await issue(user.id, storeA.id);
    await request(app.getHttpServer())
      .get('/v1/staff/example')
      .query({ storeId: storeB.id })
      .set('Authorization', `Bearer ${token}`)
      .expect(200)
      .expect(({ body }) => expect(body.storeId).toBe(storeA.id));
    await request(app.getHttpServer())
      .get('/v1/staff/example')
      .send({ storeId: storeB.id })
      .set('Authorization', `Bearer ${token}`)
      .expect(200)
      .expect(({ body }) => expect(body.storeId).toBe(storeA.id));
    await request(app.getHttpServer())
      .get('/v1/staff/example')
      .set('X-Store-Key', storeB.key)
      .set('Authorization', `Bearer ${token}`)
      .expect(200)
      .expect(({ body }) => expect(body.storeId).toBe(storeA.id));
  });

  it('rejects a customer token and requires staff authentication', async () => {
    const store = await newStore();
    const customerToken = await tokens.signCustomerAccessToken({
      customerId: randomUUID(),
      sessionId: randomUUID(),
      storeId: store.id,
    });
    await request(app.getHttpServer())
      .get('/v1/staff/example')
      .set('Authorization', `Bearer ${customerToken.token}`)
      .expect(401);
    await request(app.getHttpServer())
      .get('/v1/staff/example')
      .expect(401)
      .expect(({ body }) => expect(body.error.code).toBe('AUTH_REQUIRED'));
  });

  it('denies a STAFF user without orders.refund through the second protected route', async () => {
    const store = await newStore();
    const user = await newUser('STAFF', store);
    const token = await issue(user.id, store.id);
    await request(app.getHttpServer())
      .get('/v1/_test/staff-refund')
      .set('Authorization', `Bearer ${token}`)
      .expect(403)
      .expect(({ body }) => expect(body.error.code).toBe('FORBIDDEN'));
  });
});
