import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, closeTestApp } from '../support/create-test-app.js';
import { TestSupportModule } from '../support/test-support.module.js';
import {
  createAuthStoreFixture,
  cleanupAuthStores,
  type AuthStoreFixture,
} from './auth-fixtures.js';
import { PrismaService } from '../../src/infra/database/prisma.service.js';
import { AppConfigService } from '../../src/config/config.service.js';
import { AccessTokenService } from '../../src/common/auth/access-token.service.js';
import { StaffSessionService } from '../../src/common/auth/staff-session.service.js';
import { StaffIdentityRepository } from '../../src/infra/database/staff-identity.repository.js';
import { hashRefreshToken, generateRefreshToken } from '../../src/common/auth/refresh-token.js';

describe('staff guard (test database)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let sessions: StaffSessionService;
  let tokens: AccessTokenService;
  let config: AppConfigService;
  const users = new Set<string>();
  const stores: AuthStoreFixture[] = [];

  beforeAll(async () => {
    app = await createTestApp({ imports: [TestSupportModule] });
    prisma = app.get(PrismaService);
    config = app.get(AppConfigService);
    tokens = app.get(AccessTokenService);
    sessions = new StaffSessionService(app.get(StaffIdentityRepository), config, tokens, {
      info() {},
    } as never);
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
    const fixture = await createAuthStoreFixture(prisma);
    stores.push(fixture);
    return fixture;
  }

  async function newUser(
    role: 'OWNER' | 'ADMIN' | 'STAFF' = 'OWNER',
    store?: AuthStoreFixture,
    platform = false,
  ) {
    const marker = randomUUID().replaceAll('-', '').slice(0, 12);
    const user = await prisma.user.create({
      data: {
        email: `${marker}@example.test`,
        passwordHash: 'test-hash',
        name: 'Guard Test',
        isPlatformAdmin: platform,
      },
    });
    users.add(user.id);
    if (store && role)
      await prisma.membership.create({ data: { userId: user.id, storeId: store.id, role } });
    return user;
  }

  async function issue(userId: string, storeId: string | null) {
    const pair = await sessions.create(userId, storeId);
    return { pair, claims: await tokens.verifyStaffAccessToken(pair.accessToken) };
  }

  const staffRequest = (path: string, token: string, key?: string) => {
    let test = request(app.getHttpServer()).get(path).set('Authorization', `Bearer ${token}`);
    if (key) test = test.set('X-Store-Key', key);
    return test;
  };

  it('allows a valid STAFF token to use catalog.manage', async () => {
    const store = await newStore();
    const user = await newUser('STAFF', store);
    const { pair } = await issue(user.id, store.id);
    await staffRequest('/v1/_test/staff-catalog', pair.accessToken).expect(200);
  });

  it('denies STAFF from orders.refund', async () => {
    const store = await newStore();
    const user = await newUser('STAFF', store);
    const { pair } = await issue(user.id, store.id);
    await staffRequest('/v1/_test/staff-refund', pair.accessToken).expect(403);
  });

  it('returns AUTH_REQUIRED without an Authorization header', async () => {
    await request(app.getHttpServer())
      .get('/v1/_test/staff-catalog')
      .expect(401)
      .expect(({ body }) => expect(body.error.code).toBe('AUTH_REQUIRED'));
  });

  it('rejects duplicate Authorization headers', async () => {
    const store = await newStore();
    const user = await newUser('OWNER', store);
    const { pair } = await issue(user.id, store.id);
    await request(app.getHttpServer())
      .get('/v1/_test/staff-catalog')
      .set({ Authorization: [`Bearer ${pair.accessToken}`, `Bearer ${pair.accessToken}`] })
      .expect(401)
      .expect(({ body }) => expect(body.error.code).toBe('INVALID_ACCESS_TOKEN'));
  });

  it('maps an expired access token to ACCESS_TOKEN_EXPIRED', async () => {
    const store = await newStore();
    const user = await newUser('OWNER', store);
    const { claims } = await issue(user.id, store.id);
    const { SignJWT } = await import('jose');
    const now = Math.floor(Date.now() / 1000);
    const token = await new SignJWT({
      sub: user.id,
      sid: claims.sid,
      storeId: store.id,
      role: 'OWNER',
      platform: false,
    })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setIssuer('universal-ecom-api')
      .setAudience('staff')
      .setIssuedAt(now - 60)
      .setExpirationTime(now - 30)
      .setJti(randomUUID())
      .sign(new TextEncoder().encode(config.settings.JWT_ACCESS_SECRET_STAFF));
    await staffRequest('/v1/_test/staff-catalog', token)
      .expect(401)
      .expect(({ body }) => expect(body.error.code).toBe('ACCESS_TOKEN_EXPIRED'));
  });

  it('rejects a token with an altered payload as INVALID_ACCESS_TOKEN', async () => {
    const store = await newStore();
    const user = await newUser('OWNER', store);
    const { pair } = await issue(user.id, store.id);
    const [header, encodedPayload, signature] = pair.accessToken.split('.');
    if (!header || !encodedPayload || !signature) throw new Error('Expected a three-part JWT.');
    const payload = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >;
    payload.sub = randomUUID();
    const alteredPayload = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const forged = `${header}.${alteredPayload}.${signature}`;
    await staffRequest('/v1/_test/staff-catalog', forged)
      .expect(401)
      .expect(({ body }) => expect(body.error.code).toBe('INVALID_ACCESS_TOKEN'));
  });

  it('rejects a staff token signed with the wrong secret', async () => {
    const store = await newStore();
    const user = await newUser('OWNER', store);
    const { claims } = await issue(user.id, store.id);
    const { SignJWT } = await import('jose');
    const token = await new SignJWT({
      sub: claims.sub,
      sid: claims.sid,
      storeId: claims.storeId,
      role: claims.role,
      platform: claims.platform,
    })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setIssuer('universal-ecom-api')
      .setAudience('staff')
      .setIssuedAt()
      .setExpirationTime('5m')
      .setJti(randomUUID())
      .sign(new TextEncoder().encode(`${config.settings.JWT_ACCESS_SECRET_STAFF}-wrong`));
    await staffRequest('/v1/_test/staff-catalog', token)
      .expect(401)
      .expect(({ body }) => expect(body.error.code).toBe('INVALID_ACCESS_TOKEN'));
  });

  it('rejects a revoked session immediately', async () => {
    const store = await newStore();
    const user = await newUser('OWNER', store);
    const { pair, claims } = await issue(user.id, store.id);
    await prisma.staffSession.update({
      where: { id: claims.sid },
      data: { revokedAt: new Date() },
    });
    await staffRequest('/v1/_test/staff-catalog', pair.accessToken).expect(401);
  });

  it('rejects an expired session immediately', async () => {
    const store = await newStore();
    const user = await newUser('OWNER', store);
    const { pair, claims } = await issue(user.id, store.id);
    await prisma.staffSession.update({
      where: { id: claims.sid },
      data: { createdAt: new Date(Date.now() - 120_000), expiresAt: new Date(Date.now() - 60_000) },
    });
    await staffRequest('/v1/_test/staff-catalog', pair.accessToken).expect(401);
  });

  it('rejects the old token after session activeStoreId changes', async () => {
    const first = await newStore();
    const second = await newStore();
    const user = await newUser('OWNER', first);
    await prisma.membership.create({
      data: { userId: user.id, storeId: second.id, role: 'ADMIN' },
    });
    const { pair, claims } = await issue(user.id, first.id);
    await prisma.staffSession.update({
      where: { id: claims.sid },
      data: { activeStoreId: second.id },
    });
    await staffRequest('/v1/_test/staff-catalog', pair.accessToken).expect(401);
  });

  it('denies null-store token on a normal staff route', async () => {
    const user = await newUser();
    const { pair } = await issue(user.id, null);
    await staffRequest('/v1/_test/staff-catalog', pair.accessToken)
      .expect(403)
      .expect(({ body }) => expect(body.error.code).toBe('NO_ACTIVE_STORE'));
  });

  it('allows an active-store token on opted-in auth route without requiring its store to remain active', async () => {
    const store = await newStore();
    const user = await newUser('OWNER', store);
    const { pair } = await issue(user.id, store.id);
    await prisma.store.update({ where: { id: store.id }, data: { status: 'SUSPENDED' } });
    await staffRequest('/v1/_test/staff-no-store-ok', pair.accessToken).expect(200);
  });

  it('allows opted-in auth route after membership is removed', async () => {
    const store = await newStore();
    const user = await newUser('OWNER', store);
    const { pair } = await issue(user.id, store.id);
    await prisma.membership.deleteMany({ where: { userId: user.id, storeId: store.id } });
    await staffRequest('/v1/_test/staff-no-store-ok', pair.accessToken).expect(200);
  });

  it('returns STORE_SUSPENDED for an active token scoped to a suspended store', async () => {
    const store = await newStore();
    const user = await newUser('OWNER', store);
    const { pair } = await issue(user.id, store.id);
    await prisma.store.update({ where: { id: store.id }, data: { status: 'SUSPENDED' } });
    await staffRequest('/v1/_test/staff-catalog', pair.accessToken)
      .expect(403)
      .expect(({ body }) => expect(body.error.code).toBe('STORE_SUSPENDED'));
  });

  it('rejects a disabled user on the next request', async () => {
    const store = await newStore();
    const user = await newUser('OWNER', store);
    const { pair } = await issue(user.id, store.id);
    await prisma.user.update({ where: { id: user.id }, data: { status: 'DISABLED' } });
    await staffRequest('/v1/_test/staff-catalog', pair.accessToken).expect(401);
  });

  it('rejects a user after membership removal', async () => {
    const store = await newStore();
    const user = await newUser('OWNER', store);
    const { pair } = await issue(user.id, store.id);
    await prisma.membership.deleteMany({ where: { userId: user.id, storeId: store.id } });
    await staffRequest('/v1/_test/staff-catalog', pair.accessToken).expect(401);
  });

  it('applies role downgrade on the next request without a new token', async () => {
    const store = await newStore();
    const user = await newUser('OWNER', store);
    const { pair } = await issue(user.id, store.id);
    await prisma.membership.update({
      where: { userId_storeId: { userId: user.id, storeId: store.id } },
      data: { role: 'STAFF' },
    });
    await staffRequest('/v1/_test/staff-refund', pair.accessToken).expect(403);
  });

  it('uses only the active store membership role for a multi-store user', async () => {
    const first = await newStore();
    const second = await newStore();
    const user = await newUser('OWNER', first);
    await prisma.membership.create({
      data: { userId: user.id, storeId: second.id, role: 'STAFF' },
    });
    const { pair } = await issue(user.id, second.id);
    await staffRequest('/v1/_test/staff-refund', pair.accessToken).expect(403);
  });

  it('allows a platform admin without membership in an ACTIVE store', async () => {
    const store = await newStore();
    const user = await newUser(undefined, undefined, true);
    const { pair } = await issue(user.id, store.id);
    await staffRequest('/v1/_test/staff-refund', pair.accessToken).expect(200);
  });

  it('applies platform-admin demotion on the next request', async () => {
    const store = await newStore();
    const user = await newUser(undefined, undefined, true);
    const { pair } = await issue(user.id, store.id);
    await prisma.user.update({ where: { id: user.id }, data: { isPlatformAdmin: false } });
    await staffRequest('/v1/_test/staff-refund', pair.accessToken).expect(401);
  });

  it('ignores a different X-Store-Key and uses token store context', async () => {
    const store = await newStore();
    const other = await newStore();
    const user = await newUser('OWNER', store);
    const { pair } = await issue(user.id, store.id);
    await staffRequest('/v1/_test/staff-catalog', pair.accessToken, other.key)
      .expect(200)
      .expect(({ body }) => expect(body.id).toBe(store.id));
  });

  it('rejects customer tokens on staff routes and staff tokens on customer-auth routes', async () => {
    const store = await newStore();
    const user = await newUser('OWNER', store);
    const { pair } = await issue(user.id, store.id);
    const customerToken = await tokens.signCustomerAccessToken({
      customerId: randomUUID(),
      sessionId: randomUUID(),
      storeId: store.id,
    });
    await staffRequest('/v1/_test/staff-catalog', customerToken.token).expect(401);
    await request(app.getHttpServer())
      .get('/v1/_test/customer-store-profile')
      .set('X-Store-Key', store.key)
      .set('Authorization', `Bearer ${pair.accessToken}`)
      .expect(401);
  });

  it('keeps locked users with valid sessions authenticated', async () => {
    const store = await newStore();
    const user = await newUser('OWNER', store);
    const { pair } = await issue(user.id, store.id);
    await prisma.user.update({
      where: { id: user.id },
      data: { lockedUntil: new Date(Date.now() + 60_000) },
    });
    await staffRequest('/v1/_test/staff-catalog', pair.accessToken).expect(200);
  });

  it('provides the same complete store profile fields as storefront context', async () => {
    const store = await newStore();
    const user = await newUser('OWNER', store);
    const { pair } = await issue(user.id, store.id);
    const staffProfile = await staffRequest('/v1/_test/staff-catalog', pair.accessToken).expect(
      200,
    );
    const customer = await prisma.customer.create({
      data: {
        storeId: store.id,
        email: `c-${randomUUID()}@example.test`,
        passwordHash: 'fixture',
        name: 'Store context comparison',
      },
      select: { id: true },
    });
    const refresh = generateRefreshToken();
    const session = await prisma.customerSession.create({
      data: {
        storeId: store.id,
        customerId: customer.id,
        familyId: randomUUID(),
        tokenHash: hashRefreshToken(refresh, config.settings.REFRESH_TOKEN_PEPPER),
        expiresAt: new Date(Date.now() + 60_000),
      },
      select: { id: true },
    });
    const customerToken = await tokens.signCustomerAccessToken({
      customerId: customer.id,
      sessionId: session.id,
      storeId: store.id,
    });
    const storefrontProfile = await request(app.getHttpServer())
      .get('/v1/_test/customer-store-profile')
      .set('X-Store-Key', store.key)
      .set('Authorization', `Bearer ${customerToken.token}`)
      .expect(200);
    expect(Object.keys(staffProfile.body).sort()).toEqual(
      Object.keys(storefrontProfile.body).sort(),
    );
  });
});
