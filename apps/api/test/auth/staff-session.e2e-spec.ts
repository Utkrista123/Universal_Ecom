import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { AccessTokenService } from '../../src/common/auth/access-token.service.js';
import { StaffSessionService } from '../../src/common/auth/staff-session.service.js';
import { AppConfigService } from '../../src/config/config.service.js';
import { StaffIdentityRepository } from '../../src/infra/database/staff-identity.repository.js';
import { startAuthTestApplication, type AuthTestApplication } from './auth-e2e-setup.js';
import { cleanupStoresById } from '../support/store-fixtures.js';

describe('staff session service (test database)', () => {
  let testApp: AuthTestApplication;
  let sessions: StaffSessionService;
  let config: AppConfigService;
  let tokens: AccessTokenService;
  const users = new Set<string>();
  const stores = new Set<string>();

  beforeAll(async () => {
    testApp = await startAuthTestApplication();
    config = testApp.app.get(AppConfigService);
    tokens = testApp.app.get(AccessTokenService);
    sessions = new StaffSessionService(testApp.app.get(StaffIdentityRepository), config, tokens, {
      warn() {},
    } as never);
  });

  afterEach(async () => {
    if (users.size) {
      await testApp.prisma.staffSession.deleteMany({ where: { userId: { in: [...users] } } });
      await testApp.prisma.membership.deleteMany({ where: { userId: { in: [...users] } } });
      await testApp.prisma.user.deleteMany({ where: { id: { in: [...users] } } });
    }
    if (stores.size) await cleanupStoresById(testApp.prisma, [...stores]);
    users.clear();
    stores.clear();
  });
  afterAll(async () => testApp?.close());

  async function fixture(withMembership = true) {
    const marker = randomUUID().replaceAll('-', '').slice(0, 16);
    const store = await testApp.prisma.store.create({
      data: {
        orderCounter: { create: {} },
        slug: `staffsess-${marker}`,
        name: 'Staff session',
        currency: 'NPR',
        timezone: 'UTC',
      },
      select: { id: true },
    });
    stores.add(store.id);
    const user = await testApp.prisma.user.create({
      data: { email: `${marker}@example.test`, passwordHash: 'fixture', name: 'Staff session' },
      select: { id: true },
    });
    users.add(user.id);
    if (withMembership)
      await testApp.prisma.membership.create({
        data: { userId: user.id, storeId: store.id, role: 'OWNER' },
      });
    return { userId: user.id, storeId: store.id };
  }

  it('rotates refresh tokens and preserves family and active store', async () => {
    const { userId, storeId } = await fixture();
    const original = await sessions.create(userId, storeId);
    const rotated = await sessions.rotate(original.refreshToken);
    expect(rotated.refreshToken).not.toBe(original.refreshToken);
    const claims = await tokens.verifyStaffAccessToken(rotated.accessToken);
    expect(claims.storeId).toBe(storeId);
    const rows = await testApp.prisma.staffSession.findMany({
      where: { userId },
      select: { familyId: true, activeStoreId: true },
    });
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((row) => row.familyId)).size).toBe(1);
    expect(rows.every((row) => row.activeStoreId === storeId)).toBe(true);
  });

  it('returns generic invalid refresh for reuse within grace without revoking family', async () => {
    const { userId, storeId } = await fixture();
    const original = await sessions.create(userId, storeId);
    await sessions.rotate(original.refreshToken);
    await expect(sessions.rotate(original.refreshToken)).rejects.toMatchObject({
      response: expect.objectContaining({ errorCode: 'INVALID_REFRESH_TOKEN' }),
    });
    expect(
      await testApp.prisma.staffSession.count({ where: { userId, revokedAt: { not: null } } }),
    ).toBe(0);
  });

  it('allows exactly one simultaneous refresh to create a replacement', async () => {
    const { userId, storeId } = await fixture();
    const original = await sessions.create(userId, storeId);
    const attempts = await Promise.allSettled([
      sessions.rotate(original.refreshToken),
      sessions.rotate(original.refreshToken),
    ]);
    const winners = attempts.filter((attempt) => attempt.status === 'fulfilled');
    const losers = attempts.filter((attempt) => attempt.status === 'rejected');
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(1);
    expect((losers[0] as PromiseRejectedResult).reason).toMatchObject({
      response: { errorCode: 'INVALID_REFRESH_TOKEN' },
    });
    expect(await testApp.prisma.staffSession.count({ where: { userId } })).toBe(2);
  });

  it('revokes the family on reuse after the grace window', async () => {
    const { userId, storeId } = await fixture();
    const original = await sessions.create(userId, storeId);
    await sessions.rotate(original.refreshToken);
    const hash = (await import('../../src/common/auth/refresh-token.js')).hashRefreshToken(
      original.refreshToken,
      config.settings.REFRESH_TOKEN_PEPPER,
    );
    await testApp.prisma.staffSession.update({
      where: { tokenHash: hash },
      data: { usedAt: new Date(Date.now() - 11_000) },
    });
    await expect(sessions.rotate(original.refreshToken)).rejects.toMatchObject({
      response: expect.objectContaining({ errorCode: 'INVALID_REFRESH_TOKEN' }),
    });
    expect(
      await testApp.prisma.staffSession.count({ where: { userId, revokedAt: { not: null } } }),
    ).toBe(2);
  });

  it('drops active store when membership is removed before refresh', async () => {
    const { userId, storeId } = await fixture();
    const original = await sessions.create(userId, storeId);
    await testApp.prisma.membership.deleteMany({ where: { userId, storeId } });
    const rotated = await sessions.rotate(original.refreshToken);
    expect(await tokens.verifyStaffAccessToken(rotated.accessToken)).toMatchObject({
      storeId: null,
      role: null,
      platform: false,
    });
  });

  it('switches a member to an active store with the live database role', async () => {
    const { userId, storeId } = await fixture();
    const secondStore = await testApp.prisma.store.create({
      data: {
        orderCounter: { create: {} },
        slug: `staffswitch-${randomUUID().slice(0, 8)}`,
        name: 'Switch target',
        currency: 'NPR',
        timezone: 'UTC',
      },
      select: { id: true },
    });
    stores.add(secondStore.id);
    await testApp.prisma.membership.create({
      data: { userId, storeId: secondStore.id, role: 'STAFF' },
    });
    const original = await sessions.create(userId, storeId);
    const claims = await tokens.verifyStaffAccessToken(original.accessToken);
    const switched = await sessions.switchStore(claims.sid, userId, secondStore.id);
    expect(await tokens.verifyStaffAccessToken(switched.accessToken)).toMatchObject({
      storeId: secondStore.id,
      role: 'STAFF',
      platform: false,
    });
    expect(
      await testApp.prisma.staffSession.findUniqueOrThrow({
        where: { id: claims.sid },
        select: { activeStoreId: true },
      }),
    ).toEqual({ activeStoreId: secondStore.id });
  });

  it('refuses a non-member and suspended store during switch', async () => {
    const { userId, storeId } = await fixture();
    const other = await fixture(false);
    const current = await sessions.create(userId, storeId);
    const sid = (await tokens.verifyStaffAccessToken(current.accessToken)).sid;
    await expect(sessions.switchStore(sid, userId, other.storeId)).rejects.toMatchObject({
      status: 401,
    });
    await testApp.prisma.store.update({
      where: { id: other.storeId },
      data: { status: 'SUSPENDED' },
    });
    await testApp.prisma.membership.create({
      data: { userId, storeId: other.storeId, role: 'ADMIN' },
    });
    await expect(sessions.switchStore(sid, userId, other.storeId)).rejects.toMatchObject({
      status: 401,
    });
  });

  it('refuses switch for revoked and expired sessions', async () => {
    const { userId, storeId } = await fixture();
    const result = await sessions.create(userId, storeId);
    const sid = (await tokens.verifyStaffAccessToken(result.accessToken)).sid;
    await testApp.prisma.staffSession.update({
      where: { id: sid },
      data: { revokedAt: new Date() },
    });
    await expect(sessions.switchStore(sid, userId, storeId)).rejects.toMatchObject({ status: 401 });
    await testApp.prisma.staffSession.update({
      where: { id: sid },
      data: {
        revokedAt: null,
        createdAt: new Date(Date.now() - 2 * 60 * 60_000),
        expiresAt: new Date(Date.now() - 60 * 60_000),
      },
    });
    await expect(sessions.switchStore(sid, userId, storeId)).rejects.toMatchObject({ status: 401 });
  });

  it('clears active store on refresh when the store is suspended', async () => {
    const { userId, storeId } = await fixture();
    const original = await sessions.create(userId, storeId);
    await testApp.prisma.store.update({ where: { id: storeId }, data: { status: 'SUSPENDED' } });
    const rotated = await sessions.rotate(original.refreshToken);
    expect(await tokens.verifyStaffAccessToken(rotated.accessToken)).toMatchObject({
      storeId: null,
      role: null,
      platform: false,
    });
    expect(
      await testApp.prisma.staffSession.findFirstOrThrow({
        where: { userId, usedAt: null },
        select: { activeStoreId: true },
      }),
    ).toEqual({ activeStoreId: null });
  });

  it('lets platform admins refresh and switch without memberships using null role', async () => {
    const { userId, storeId } = await fixture(false);
    await testApp.prisma.user.update({ where: { id: userId }, data: { isPlatformAdmin: true } });
    const platformStore = await sessions.create(userId, null);
    expect(await tokens.verifyStaffAccessToken(platformStore.accessToken)).toMatchObject({
      platform: true,
      role: null,
      storeId: null,
    });
    const platformClaims = await tokens.verifyStaffAccessToken(platformStore.accessToken);
    const refreshed = await sessions.rotate(platformStore.refreshToken);
    expect(await tokens.verifyStaffAccessToken(refreshed.accessToken)).toMatchObject({
      platform: true,
      role: null,
      storeId: null,
    });
    const switched = await sessions.switchStore(platformClaims.sid, userId, storeId);
    expect(await tokens.verifyStaffAccessToken(switched.accessToken)).toMatchObject({
      platform: true,
      role: null,
      storeId,
    });
    const suspended = await testApp.prisma.store.create({
      data: {
        orderCounter: { create: {} },
        slug: `platform-susp-${randomUUID().slice(0, 8)}`,
        name: 'Suspended',
        status: 'SUSPENDED',
        currency: 'NPR',
        timezone: 'UTC',
      },
      select: { id: true },
    });
    stores.add(suspended.id);
    await expect(
      sessions.switchStore(platformClaims.sid, userId, suspended.id),
    ).rejects.toMatchObject({ status: 401 });
  });

  it('keeps platform role null when the platform admin is also a member', async () => {
    const { userId, storeId } = await fixture();
    await testApp.prisma.user.update({ where: { id: userId }, data: { isPlatformAdmin: true } });
    const pair = await sessions.create(userId, storeId);
    expect(await tokens.verifyStaffAccessToken(pair.accessToken)).toMatchObject({
      platform: true,
      role: null,
      storeId,
    });
  });

  it('uses the same invalid-refresh status and body for revoked, expired, unknown and malformed tokens', async () => {
    const { userId, storeId } = await fixture();
    const pair = await sessions.create(userId, storeId);
    const hashRefreshToken = (await import('../../src/common/auth/refresh-token.js'))
      .hashRefreshToken;
    const oldHash = hashRefreshToken(pair.refreshToken, config.settings.REFRESH_TOKEN_PEPPER);
    await testApp.prisma.staffSession.update({
      where: { tokenHash: oldHash },
      data: { revokedAt: new Date() },
    });
    const expiredPair = await sessions.create(userId, storeId);
    await testApp.prisma.staffSession.update({
      where: {
        tokenHash: hashRefreshToken(expiredPair.refreshToken, config.settings.REFRESH_TOKEN_PEPPER),
      },
      data: {
        createdAt: new Date(Date.now() - 2 * 60 * 60_000),
        expiresAt: new Date(Date.now() - 60 * 60_000),
      },
    });
    const inputs = [
      pair.refreshToken,
      expiredPair.refreshToken,
      `rt_${'z'.repeat(32)}`,
      'malformed',
    ];
    const outcomes = await Promise.all(
      inputs.map(async (input) => {
        try {
          await sessions.rotate(input);
          return null;
        } catch (error) {
          const exception = error as { getStatus(): number; getResponse(): unknown };
          return { status: exception.getStatus(), body: exception.getResponse() };
        }
      }),
    );
    expect(outcomes[0]).toEqual(outcomes[1]);
    expect(outcomes[1]).toEqual(outcomes[2]);
    expect(outcomes[2]).toEqual(outcomes[3]);
    expect(outcomes[0]).toMatchObject({
      status: 401,
      body: { errorCode: 'INVALID_REFRESH_TOKEN' },
    });
  });
});
