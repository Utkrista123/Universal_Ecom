import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { SignJWT } from 'jose';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { PrismaService } from '../src/infra/database/prisma.service.js';
import type { PasswordService } from '../src/common/auth/password.service.js';
import type { StaffSessionService } from '../src/common/auth/staff-session.service.js';
import type { StoreAdminGlobalService } from '../src/infra/database/store-admin-global.service.js';
import { generateStoreKey } from '../src/modules/stores/store-key.js';
import { getOptionsToken, type ThrottlerModuleOptions } from '@nestjs/throttler';
import {
  appliesPlatformThrottle,
  platformIpTracker,
} from '../src/modules/platform-admin/platform-throttle.js';

describe('platform administration', () => {
  const prior = new Map<string, string | undefined>();
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let passwords: PasswordService;
  let sessions: StaffSessionService;
  let admin: StoreAdminGlobalService;
  const users: string[] = [];
  const logChunks: string[] = [];
  const stores: { id: string; slug: string; key: string; domainId: string; keyId: string }[] = [];
  const marker = () => randomUUID().replaceAll('-', '').slice(0, 18);

  beforeAll(async () => {
    for (const [name, value] of Object.entries({
      PLATFORM_READ_RATE_LIMIT_MAX: '1000',
      PLATFORM_WRITE_RATE_LIMIT_MAX: '1000',
      PLATFORM_RATE_LIMIT_TTL_SECONDS: '60',
      STAFF_AUTH_RATE_LIMIT_MAX: '1000',
      STAFF_AUTH_RATE_LIMIT_TTL_SECONDS: '60',
      AUTH_RATE_LIMIT_MAX: '1000',
      RATE_LIMIT_MAX: '100000',
    })) {
      prior.set(name, process.env[name]);
      process.env[name] = value;
    }
    const support = await import('./support/create-test-app.js');
    const { TestSupportModule } = await import('./support/test-support.module.js');
    const logStream = new Writable({
      write(chunk, _encoding, callback) {
        logChunks.push(String(chunk));
        callback();
      },
    });
    app = await support.createTestApp({
      imports: [TestSupportModule],
      loggerDestination: logStream as never,
    });
    prisma = app.get((await import('../src/infra/database/prisma.service.js')).PrismaService);
    passwords = app.get((await import('../src/common/auth/password.service.js')).PasswordService);
    sessions = app.get(
      (await import('../src/common/auth/staff-session.service.js')).StaffSessionService,
    );
    admin = app.get(
      (await import('../src/infra/database/store-admin-global.service.js')).StoreAdminGlobalService,
    );
  });

  afterEach(async () => {
    if (users.length) {
      await prisma.staffSession.deleteMany({ where: { userId: { in: [...users] } } });
      await prisma.membership.deleteMany({ where: { userId: { in: [...users] } } });
      await prisma.user.deleteMany({ where: { id: { in: [...users] } } });
      users.length = 0;
    }
  });

  afterAll(async () => {
    if (app) await (await import('./support/create-test-app.js')).closeTestApp(app);
    for (const [name, value] of prior) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  async function makeStore(): Promise<(typeof stores)[number]> {
    const slug = `e2e-${marker()}`;
    const key = generateStoreKey();
    const store = await prisma.store.create({
      data: {
        orderCounter: { create: {} },
        slug,
        name: `Platform ${slug}`,
        currency: 'NPR',
        timezone: 'Asia/Kathmandu',
      },
    });
    const domain = await prisma.storeDomain.create({
      data: { storeId: store.id, host: `${slug}.localhost`, isPrimary: true },
    });
    await prisma.storeSettings.create({ data: { storeId: store.id } });
    const apiKey = await prisma.storeApiKey.create({
      data: {
        storeId: store.id,
        name: `test-key-${marker()}`,
        keyPrefix: key.prefix,
        keyHash: key.hash,
      },
    });
    const fixture = { id: store.id, slug, key: key.key, domainId: domain.id, keyId: apiKey.id };
    stores.push(fixture);
    return fixture;
  }

  async function makeUser(platform: boolean, storeId: string | null = null) {
    const id = randomUUID();
    await prisma.user.create({
      data: {
        id,
        email: `admin-${id}@example.test`,
        passwordHash: await passwords.hash('Test-Strong-Password-984!'),
        name: 'Platform Test',
        isPlatformAdmin: platform,
      },
    });
    users.push(id);
    const pair = await sessions.create(id, storeId);
    return { id, token: pair.accessToken };
  }

  function platform(token: string) {
    const server = app.getHttpServer();
    const authorization = `Bearer ${token}`;
    return {
      get: (path: string) => request(server).get(path).set('Authorization', authorization),
      post: (path: string) => request(server).post(path).set('Authorization', authorization),
      patch: (path: string) => request(server).patch(path).set('Authorization', authorization),
      delete: (path: string) => request(server).delete(path).set('Authorization', authorization),
    };
  }
  const createInput = (slug: string) => ({
    slug,
    name: `Created ${slug}`,
    currency: 'NPR',
    timezone: 'Asia/Kathmandu',
    defaultLocale: 'en',
    keyName: `first-key-${marker()}`,
  });

  it('rejects missing, forged, customer, and non-platform credentials before store lookup', async () => {
    const store = await makeStore();
    const ordinary = await makeUser(false);
    const rejected = await request(app.getHttpServer())
      .get('/v1/platform/stores')
      .set('X-Store-Key', store.key);
    expect(rejected.status).toBe(401);
    expect((await platform('not-a-jwt').get('/v1/platform/stores')).status).toBe(401);
    expect((await platform(ordinary.token).get('/v1/platform/stores')).status).toBe(403);
    await prisma.membership.create({
      data: { userId: ordinary.id, storeId: store.id, role: 'OWNER' },
    });
    const storeOwner = await sessions.create(ordinary.id, store.id);
    expect((await platform(storeOwner.accessToken).get('/v1/platform/stores')).status).toBe(403);
    const { AccessTokenService } = await import('../src/common/auth/access-token.service.js');
    const customerToken = await app.get(AccessTokenService).signCustomerAccessToken({
      customerId: randomUUID(),
      sessionId: randomUUID(),
      storeId: randomUUID(),
    });
    expect((await platform(customerToken.token).get('/v1/platform/stores')).status).toBe(401);
    const platformUser = await makeUser(true);
    const liveClaims = await app.get(AccessTokenService).verifyStaffAccessToken(platformUser.token);
    expect((await platform(platformUser.token).get('/v1/platform/stores')).status).toBe(200);
    const { AppConfigService } = await import('../src/config/config.service.js');
    const config = app.get(AppConfigService);
    const now = Math.floor(Date.now() / 1000);
    const expired = await new SignJWT({
      sub: platformUser.id,
      sid: liveClaims.sid,
      storeId: null,
      role: null,
      platform: true,
    })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setIssuer('universal-ecom-api')
      .setAudience('staff')
      .setIssuedAt(now - 60)
      .setExpirationTime(now - 30)
      .setJti(randomUUID())
      .sign(new TextEncoder().encode(config.settings.JWT_ACCESS_SECRET_STAFF));
    expect((await platform(expired).get('/v1/platform/stores')).body.error.code).toBe(
      'ACCESS_TOKEN_EXPIRED',
    );
  });

  it('accepts platform sessions with null and store-scoped active store and ignores X-Store-Key', async () => {
    const store = await makeStore();
    const user = await makeUser(true);
    const scoped = await sessions.create(user.id, store.id);
    expect(
      (await platform(user.token).get('/v1/platform/stores').set('X-Store-Key', 'invalid')).status,
    ).toBe(200);
    expect(
      (await platform(scoped.accessToken).get('/v1/platform/stores').set('X-Store-Key', store.key))
        .status,
    ).toBe(200);
  });

  it('uses live platform status, account status, and session revocation checks on the next request', async () => {
    await makeStore();
    const demoted = await makeUser(true);
    expect((await platform(demoted.token).get('/v1/platform/stores')).status).toBe(200);
    await prisma.user.update({ where: { id: demoted.id }, data: { isPlatformAdmin: false } });
    expect((await platform(demoted.token).get('/v1/platform/stores')).status).toBe(403);
    const disabled = await makeUser(true);
    await prisma.user.update({ where: { id: disabled.id }, data: { status: 'DISABLED' } });
    expect((await platform(disabled.token).get('/v1/platform/stores')).status).toBe(401);
    const revoked = await makeUser(true);
    await prisma.staffSession.updateMany({
      where: { userId: revoked.id },
      data: { revokedAt: new Date() },
    });
    expect((await platform(revoked.token).get('/v1/platform/stores')).status).toBe(401);
  });

  it('creates a store, settings, first key and one audit row in one operation', async () => {
    const user = await makeUser(true);
    const input = createInput(`e2e-${marker()}`);
    const requestId = randomUUID();
    const response = await platform(user.token)
      .post('/v1/platform/stores')
      .set('X-Request-Id', requestId)
      .send(input);
    expect(response.status).toBe(201);
    expect(response.body.plaintextKey).toMatch(/^pk_/);
    const storeId = response.body.store.id as string;
    const [settings, keys, audit] = await Promise.all([
      prisma.storeSettings.findUnique({ where: { storeId } }),
      prisma.storeApiKey.findMany({ where: { storeId } }),
      prisma.auditLog.findMany({ where: { storeId } }),
    ]);
    expect(settings).not.toBeNull();
    expect(keys).toHaveLength(1);
    expect(response.body.plaintextKey).not.toBe(keys[0]?.keyHash);
    expect(JSON.stringify(response.body)).not.toContain(keys[0]?.keyHash);
    expect(audit).toMatchObject([
      expect.objectContaining({
        action: 'PLATFORM_STORE_CREATED',
        actorUserId: user.id,
        storeId,
        requestId,
      }),
    ]);
  });

  it('rejects duplicate and reserved slugs, unsupported currency, and unknown request fields', async () => {
    const store = await makeStore();
    const user = await makeUser(true);
    expect(
      (await platform(user.token).post('/v1/platform/stores').send(createInput(store.slug))).status,
    ).toBe(409);
    expect(
      (await platform(user.token).post('/v1/platform/stores').send(createInput('admin'))).status,
    ).toBe(400);
    expect(
      (
        await platform(user.token)
          .post('/v1/platform/stores')
          .send({ ...createInput(`e2e-${marker()}`), currency: 'CAD' })
      ).status,
    ).toBe(400);
    expect(
      (
        await platform(user.token)
          .post('/v1/platform/stores')
          .send({ ...createInput(`e2e-${marker()}`), surprise: true })
      ).status,
    ).toBe(400);
  });

  it('lists stores with pagination, caps page size, and gets one store', async () => {
    const store = await makeStore();
    const user = await makeUser(true);
    const list = await platform(user.token).get('/v1/platform/stores?limit=1');
    expect(list.status).toBe(200);
    expect(list.body.items).toHaveLength(1);
    expect(list.body.nextCursor).toBeTruthy();
    const next = await platform(user.token).get(
      `/v1/platform/stores?limit=1&cursor=${encodeURIComponent(list.body.nextCursor)}`,
    );
    expect(next.body.items[0].id).not.toBe(list.body.items[0].id);
    const detail = await platform(user.token).get(`/v1/platform/stores/${store.id}`);
    expect(detail.body.id).toBe(store.id);
    expect(JSON.stringify(detail.body)).not.toContain(store.key);
    expect(JSON.stringify(detail.body)).not.toContain(
      (await prisma.storeApiKey.findUniqueOrThrow({ where: { id: store.keyId } })).keyHash,
    );
    expect((await platform(user.token).get('/v1/platform/stores?limit=101')).status).toBe(400);
  });

  it('suspends and restores a store immediately for key-resolved storefront traffic', async () => {
    const store = await makeStore();
    const user = await makeUser(true);
    const scoped = await sessions.create(user.id, store.id);
    expect(
      (
        await platform(user.token)
          .patch(`/v1/platform/stores/${store.id}/status`)
          .send({ status: 'SUSPENDED' })
      ).status,
    ).toBe(200);
    expect(
      (await request(app.getHttpServer()).get('/v1/store').set('X-Store-Key', store.key)).body.error
        .code,
    ).toBe('STORE_SUSPENDED');
    expect((await platform(scoped.accessToken).get('/v1/staff/example')).body.error.code).toBe(
      'STORE_SUSPENDED',
    );
    expect(
      (
        await platform(user.token)
          .patch(`/v1/platform/stores/${store.id}/status`)
          .send({ status: 'ACTIVE' })
      ).status,
    ).toBe(200);
    expect(
      (await request(app.getHttpServer()).get('/v1/store').set('X-Store-Key', store.key)).status,
    ).toBe(200);
    expect((await platform(scoped.accessToken).get('/v1/staff/example')).status).toBe(200);
  });

  it('creates keys once, lists metadata only, resolves new keys, and revokes immediately', async () => {
    const store = await makeStore();
    const user = await makeUser(true);
    const created = await platform(user.token)
      .post(`/v1/platform/stores/${store.id}/api-keys`)
      .send({ name: `rotate-${marker()}` });
    expect(created.status).toBe(201);
    const plaintext = created.body.plaintextKey as string;
    expect(
      (await request(app.getHttpServer()).get('/v1/store').set('X-Store-Key', plaintext)).status,
    ).toBe(200);
    const listed = await platform(user.token).get(`/v1/platform/stores/${store.id}/api-keys`);
    expect(JSON.stringify(listed.body)).not.toContain(plaintext);
    const row = await prisma.storeApiKey.findFirstOrThrow({
      where: { storeId: store.id, name: { startsWith: 'rotate-' } },
    });
    expect(JSON.stringify(listed.body)).not.toContain(row.keyHash);
    expect(logChunks.join('')).not.toContain(plaintext);
    expect(logChunks.join('')).not.toContain(row.keyHash);
    expect(
      (await platform(user.token).delete(`/v1/platform/stores/${store.id}/api-keys/${store.keyId}`))
        .status,
    ).toBe(204);
    expect(
      (await request(app.getHttpServer()).get('/v1/store').set('X-Store-Key', plaintext)).status,
    ).toBe(200);
    expect(
      (await platform(user.token).delete(`/v1/platform/stores/${store.id}/api-keys/${row.id}`))
        .status,
    ).toBe(204);
    expect(
      (await request(app.getHttpServer()).get('/v1/store').set('X-Store-Key', plaintext)).body.error
        .code,
    ).toBe('INVALID_STORE_KEY');
    const audit = await prisma.auditLog.findMany({ where: { storeId: store.id } });
    expect(JSON.stringify(audit)).not.toContain(plaintext);
    expect(JSON.stringify(audit)).not.toContain(row.keyHash);
  });

  it('returns 404 without audit for mismatched nested ids, missing domains, and already revoked keys', async () => {
    const storeA = await makeStore();
    const storeB = await makeStore();
    const user = await makeUser(true);
    const before = await prisma.auditLog.count({
      where: { storeId: { in: [storeA.id, storeB.id] } },
    });
    expect(
      (
        await platform(user.token).delete(
          `/v1/platform/stores/${storeA.id}/domains/${storeB.domainId}`,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await platform(user.token).delete(
          `/v1/platform/stores/${storeA.id}/api-keys/${storeB.keyId}`,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await platform(user.token).delete(
          `/v1/platform/stores/${storeA.id}/domains/${randomUUID()}`,
        )
      ).status,
    ).toBe(404);
    await platform(user.token).delete(`/v1/platform/stores/${storeA.id}/api-keys/${storeA.keyId}`);
    const afterFirstRevoke = await prisma.auditLog.count({ where: { storeId: storeA.id } });
    expect(
      (
        await platform(user.token).delete(
          `/v1/platform/stores/${storeA.id}/api-keys/${storeA.keyId}`,
        )
      ).status,
    ).toBe(404);
    expect(await prisma.auditLog.count({ where: { storeId: storeA.id } })).toBe(afterFirstRevoke);
    expect(
      await prisma.auditLog.count({ where: { storeId: { in: [storeA.id, storeB.id] } } }),
    ).toBe(before + 1);
  });

  it('adds normalized domains, assigns the first primary, enforces promotion before removal, and serializes concurrent promotions', async () => {
    const store = await makeStore();
    const user = await makeUser(true);
    const sharedHost = `shop-${marker()}.example.com`;
    const second = await platform(user.token)
      .post(`/v1/platform/stores/${store.id}/domains`)
      .send({ host: ` ${sharedHost.toUpperCase()} ` });
    expect(second.status).toBe(201);
    expect(second.body.host).toBe(sharedHost);
    const emptySlug = `e2e-${marker()}`;
    const emptyStore = await prisma.store.create({
      data: {
        orderCounter: { create: {} },
        slug: emptySlug,
        name: emptySlug,
        currency: 'NPR',
        timezone: 'Asia/Kathmandu',
      },
    });
    const firstDomain = await platform(user.token)
      .post(`/v1/platform/stores/${emptyStore.id}/domains`)
      .send({ host: `${emptySlug}.example.com` });
    expect(firstDomain.body.isPrimary).toBe(true);
    const foreignStore = await makeStore();
    expect(
      (
        await platform(user.token)
          .post(`/v1/platform/stores/${foreignStore.id}/domains`)
          .send({ host: sharedHost })
      ).status,
    ).toBe(409);
    expect(
      (
        await platform(user.token)
          .post(`/v1/platform/stores/${foreignStore.id}/domains`)
          .send({ host: 'https://bad.example.com' })
      ).status,
    ).toBe(400);
    expect(
      (
        await platform(user.token).delete(
          `/v1/platform/stores/${store.id}/domains/${store.domainId}`,
        )
      ).status,
    ).toBe(409);
    const third = await platform(user.token)
      .post(`/v1/platform/stores/${store.id}/domains`)
      .send({ host: `third-${marker()}.example.com` });
    const results = await Promise.all([
      platform(user.token).patch(
        `/v1/platform/stores/${store.id}/domains/${second.body.id}/primary`,
      ),
      platform(user.token).patch(
        `/v1/platform/stores/${store.id}/domains/${third.body.id}/primary`,
      ),
    ]);
    expect(results.every((result) => result.status === 200)).toBe(true);
    expect(await prisma.storeDomain.count({ where: { storeId: store.id, isPrimary: true } })).toBe(
      1,
    );
  });

  it('validates audit cursors, filters, and date ranges', async () => {
    const store = await makeStore();
    const user = await makeUser(true);
    await platform(user.token)
      .patch(`/v1/platform/stores/${store.id}/status`)
      .send({ status: 'SUSPENDED' });
    expect((await platform(user.token).get('/v1/platform/audit-logs?cursor=bad')).status).toBe(400);
    expect(
      (
        await platform(user.token).get(
          '/v1/platform/audit-logs?from=2026-02-01T00:00:00.000Z&to=2026-01-01T00:00:00.000Z',
        )
      ).status,
    ).toBe(400);
    const filtered = await platform(user.token).get(
      `/v1/platform/audit-logs?storeId=${store.id}&action=PLATFORM_STORE_STATUS_CHANGED&limit=1`,
    );
    expect(filtered.status).toBe(200);
    expect(filtered.body.items).toHaveLength(1);
    const byActorAndDates = await platform(user.token).get(
      `/v1/platform/audit-logs?actorUserId=${user.id}&from=2020-01-01T00:00:00.000Z&to=2099-01-01T00:00:00.000Z`,
    );
    expect(byActorAndDates.status).toBe(200);
    expect(
      byActorAndDates.body.items.some((row: { storeId: string }) => row.storeId === store.id),
    ).toBe(true);
    await platform(user.token)
      .post(`/v1/platform/stores/${store.id}/api-keys`)
      .send({ name: `audit-pagination-${marker()}` });
    const firstPage = await platform(user.token).get('/v1/platform/audit-logs?limit=1');
    expect(firstPage.body.nextCursor).toBeTruthy();
    const secondPage = await platform(user.token).get(
      `/v1/platform/audit-logs?limit=1&cursor=${encodeURIComponent(firstPage.body.nextCursor)}`,
    );
    expect(secondPage.status).toBe(200);
    expect(secondPage.body.items).toHaveLength(1);
    expect(secondPage.body.items[0].id).not.toBe(firstPage.body.items[0].id);
  });

  it('writes a platform store-access audit row only on successful switch-store without membership', async () => {
    const store = await makeStore();
    const user = await makeUser(true);
    const switched = await platform(user.token)
      .post('/v1/staff/auth/switch-store')
      .send({ storeId: store.id });
    expect(switched.status).toBe(200);
    expect(
      await prisma.auditLog.count({
        where: { action: 'PLATFORM_ADMIN_STORE_ACCESS', actorUserId: user.id, storeId: store.id },
      }),
    ).toBe(1);
  });

  it('does not write platform store-access audit when switch-store is allowed by membership', async () => {
    const store = await makeStore();
    const user = await makeUser(true);
    await prisma.membership.create({ data: { userId: user.id, storeId: store.id, role: 'ADMIN' } });
    const switched = await platform(user.token)
      .post('/v1/staff/auth/switch-store')
      .send({ storeId: store.id });
    expect(switched.status).toBe(200);
    expect(
      await prisma.auditLog.count({
        where: { action: 'PLATFORM_ADMIN_STORE_ACCESS', actorUserId: user.id, storeId: store.id },
      }),
    ).toBe(0);
  });

  it('writes one correctly attributed audit row for each status, domain, and key mutation', async () => {
    const store = await makeStore();
    const user = await makeUser(true);
    const baseline = await prisma.auditLog.count({ where: { storeId: store.id } });
    const status = await platform(user.token)
      .patch(`/v1/platform/stores/${store.id}/status`)
      .send({ status: 'SUSPENDED' });
    expect(status.status).toBe(200);
    await platform(user.token)
      .patch(`/v1/platform/stores/${store.id}/status`)
      .send({ status: 'ACTIVE' })
      .expect(200);
    const added = await platform(user.token)
      .post(`/v1/platform/stores/${store.id}/domains`)
      .send({ host: `audit-${marker()}.example.com` });
    const promoted = await platform(user.token).patch(
      `/v1/platform/stores/${store.id}/domains/${added.body.id}/primary`,
    );
    expect(promoted.status).toBe(200);
    expect(
      (
        await platform(user.token).delete(
          `/v1/platform/stores/${store.id}/domains/${store.domainId}`,
        )
      ).status,
    ).toBe(204);
    const createdKey = await platform(user.token)
      .post(`/v1/platform/stores/${store.id}/api-keys`)
      .send({ name: `audit-key-${marker()}` });
    expect(createdKey.status).toBe(201);
    expect(
      (
        await platform(user.token).delete(
          `/v1/platform/stores/${store.id}/api-keys/${createdKey.body.apiKey.id}`,
        )
      ).status,
    ).toBe(204);
    const rows = await prisma.auditLog.findMany({
      where: { storeId: store.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(rows).toHaveLength(baseline + 7);
    const actions = rows.slice(baseline).map((row) => row.action);
    for (const action of [
      'PLATFORM_STORE_STATUS_CHANGED',
      'PLATFORM_DOMAIN_ADDED',
      'PLATFORM_DOMAIN_PRIMARY_CHANGED',
      'PLATFORM_DOMAIN_REMOVED',
      'PLATFORM_API_KEY_CREATED',
      'PLATFORM_API_KEY_REVOKED',
    ]) {
      expect(actions.filter((entry) => entry === action)).toHaveLength(
        action === 'PLATFORM_STORE_STATUS_CHANGED' ? 2 : 1,
      );
    }
    for (const row of rows.slice(baseline)) {
      expect(row.actorUserId).toBe(user.id);
      expect(row.storeId).toBe(store.id);
      expect(row.requestId).toEqual(expect.any(String));
    }
  });

  it('keeps platform read throttle counters separate from staff and storefront buckets', async () => {
    const store = await makeStore();
    const user = await makeUser(true);
    const support = await import('./support/create-test-app.js');
    const throttleOptions: ThrottlerModuleOptions = [
      { name: 'default', ttl: 60_000, limit: 1000 },
      { name: 'staffLogin', ttl: 60_000, limit: 1000 },
      { name: 'staffRefresh', ttl: 60_000, limit: 1000 },
      { name: 'staffOther', ttl: 60_000, limit: 1000 },
      {
        name: 'platformRead',
        ttl: 60_000,
        limit: 2,
        getTracker: (req) => platformIpTracker(req),
        skipIf: (ctx) => !appliesPlatformThrottle(ctx, 'read'),
      },
      {
        name: 'platformWrite',
        ttl: 60_000,
        limit: 1,
        getTracker: (req) => platformIpTracker(req),
        skipIf: (ctx) => !appliesPlatformThrottle(ctx, 'write'),
      },
    ];
    const throttleApp = await support.createTestApp({
      overrides: [{ token: getOptionsToken(), value: throttleOptions }],
    });
    try {
      const limited = (path: string) =>
        request(throttleApp.getHttpServer()).get(path).set('Authorization', `Bearer ${user.token}`);
      expect((await limited('/v1/platform/stores')).status).toBe(200);
      expect((await limited('/v1/platform/stores')).status).toBe(200);
      expect((await limited('/v1/platform/stores')).status).toBe(429);
      expect((await limited('/v1/staff/auth/me')).status).toBe(200);
      expect(
        (await request(throttleApp.getHttpServer()).get('/v1/store').set('X-Store-Key', store.key))
          .status,
      ).toBe(200);
      expect(
        (
          await request(throttleApp.getHttpServer())
            .post('/v1/customer/auth/register')
            .set('X-Store-Key', store.key)
            .send({
              email: `throttle-${marker()}@example.test`,
              password: 'Customer-Password-921!',
              name: 'Throttle test',
            })
        ).status,
      ).toBe(201);
      const write = () =>
        request(throttleApp.getHttpServer())
          .post('/v1/platform/stores')
          .set('Authorization', `Bearer ${user.token}`)
          .send(createInput(`e2e-${marker()}`));
      expect((await write()).status).toBe(201);
      expect((await write()).status).toBe(429);
    } finally {
      await support.closeTestApp(throttleApp);
    }
  });

  it('rolls back every mutating operation when the audit insert fails', async () => {
    const store = await makeStore();
    const secondDomain = await prisma.storeDomain.create({
      data: { storeId: store.id, host: `second-${marker()}.example.com` },
    });
    const user = await makeUser(true);
    await sessions.create(user.id, null);
    const failName = `test_reject_audit_${marker()}`;
    await prisma.$executeRawUnsafe(
      `CREATE FUNCTION ${failName}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.actor_user_id = '${user.id}'::uuid THEN RAISE EXCEPTION 'forced audit failure'; END IF; RETURN NEW; END; $$`,
    );
    await prisma.$executeRawUnsafe(
      `CREATE TRIGGER ${failName} BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION ${failName}()`,
    );
    try {
      const newSlug = `e2e-${marker()}`;
      await expect(
        admin.createStore({ ...createInput(newSlug), actorUserId: user.id, requestId: null }),
      ).rejects.toThrow();
      expect(await prisma.store.findUnique({ where: { slug: newSlug } })).toBeNull();
      await expect(admin.setStoreStatus(store.id, 'SUSPENDED', user.id, null)).rejects.toThrow();
      expect((await prisma.store.findUniqueOrThrow({ where: { id: store.id } })).status).toBe(
        'ACTIVE',
      );
      await expect(
        admin.addDomain(store.id, `add-${marker()}.example.com`, user.id, null),
      ).rejects.toThrow();
      expect(await prisma.storeDomain.count({ where: { storeId: store.id } })).toBe(2);
      await expect(admin.removeDomain(store.id, secondDomain.id, user.id, null)).rejects.toThrow();
      expect(
        await prisma.storeDomain.findUnique({ where: { id: secondDomain.id } }),
      ).not.toBeNull();
      await expect(
        admin.setPrimaryDomain(store.id, secondDomain.id, user.id, null),
      ).rejects.toThrow();
      expect(
        await prisma.storeDomain.findFirstOrThrow({
          where: { storeId: store.id, isPrimary: true },
        }),
      ).toMatchObject({ id: store.domainId });
      await expect(admin.createApiKey(store.id, 'fail', user.id, null)).rejects.toThrow();
      expect(await prisma.storeApiKey.count({ where: { storeId: store.id } })).toBe(1);
      await expect(admin.revokeApiKey(store.id, store.keyId, user.id, null)).rejects.toThrow();
      expect(
        (await prisma.storeApiKey.findUniqueOrThrow({ where: { id: store.keyId } })).revokedAt,
      ).toBeNull();
      await expect(
        admin.switchStoreWithAudit(
          (await prisma.staffSession.findFirstOrThrow({ where: { userId: user.id } })).id,
          user.id,
          (await prisma.staffSession.findFirstOrThrow({ where: { userId: user.id } })).familyId,
          store.id,
          true,
          null,
        ),
      ).rejects.toThrow();
      expect(
        (await prisma.staffSession.findFirstOrThrow({ where: { userId: user.id } })).activeStoreId,
      ).toBeNull();
    } finally {
      await prisma.$executeRawUnsafe(`DROP TRIGGER ${failName} ON audit_logs`);
      await prisma.$executeRawUnsafe(`DROP FUNCTION ${failName}()`);
    }
  });

  it('rejects UPDATE and DELETE against the append-only audit table', async () => {
    const user = await makeUser(true);
    const created = await platform(user.token)
      .post('/v1/platform/stores')
      .send(createInput(`e2e-${marker()}`));
    const id = created.body.store.id as string;
    const row = await prisma.auditLog.findFirstOrThrow({ where: { storeId: id } });
    await expect(
      prisma.auditLog.update({ where: { id: row.id }, data: { targetType: 'changed' } }),
    ).rejects.toThrow();
    await expect(prisma.auditLog.delete({ where: { id: row.id } })).rejects.toThrow();
  });
});
