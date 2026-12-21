import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { StaffIdentityRepository } from '../src/infra/database/staff-identity.repository.js';
import { startAuthTestApplication, type AuthTestApplication } from './auth/auth-e2e-setup.js';
import { cleanupStoresById } from './support/store-fixtures.js';

describe('StaffIdentityRepository (test database)', () => {
  let testApp: AuthTestApplication;
  let repository: StaffIdentityRepository;
  const createdUsers = new Set<string>();
  const createdStores = new Set<string>();
  const createdSessions = new Set<string>();

  beforeAll(async () => {
    testApp = await startAuthTestApplication();
    repository = testApp.app.get(StaffIdentityRepository);
  });

  afterEach(async () => {
    if (createdUsers.size)
      await testApp.prisma.staffSession.deleteMany({
        where: { userId: { in: [...createdUsers] } },
      });
    if (createdUsers.size) {
      await testApp.prisma.membership.deleteMany({ where: { userId: { in: [...createdUsers] } } });
      await testApp.prisma.user.deleteMany({ where: { id: { in: [...createdUsers] } } });
    }
    if (createdStores.size) await cleanupStoresById(testApp.prisma, [...createdStores]);
    createdSessions.clear();
    createdUsers.clear();
    createdStores.clear();
  });

  afterAll(async () => testApp?.close());

  async function fixture(
    options: {
      membership?: boolean;
      activeStoreId?: string | null;
      familyId?: string;
      expired?: boolean;
    } = {},
  ) {
    const marker = randomUUID().replaceAll('-', '').slice(0, 16);
    const store = await testApp.prisma.store.create({
      data: {
        orderCounter: { create: {} },
        slug: `repo-${marker}`,
        name: 'Repository test',
        currency: 'NPR',
        timezone: 'UTC',
      },
      select: { id: true },
    });
    createdStores.add(store.id);
    const user = await testApp.prisma.user.create({
      data: {
        email: `${marker}@example.test`,
        passwordHash: 'fixture-hash',
        name: 'Repository test',
      },
      select: { id: true },
    });
    createdUsers.add(user.id);
    if (options.membership !== false) {
      await testApp.prisma.membership.create({
        data: { userId: user.id, storeId: store.id, role: 'OWNER' },
      });
    }
    const createdAt = options.expired ? new Date(Date.now() - 2 * 60 * 60_000) : new Date();
    const expiresAt = options.expired
      ? new Date(Date.now() - 60 * 60_000)
      : new Date(Date.now() + 60_000);
    const session = await testApp.prisma.staffSession.create({
      data: {
        userId: user.id,
        familyId: options.familyId ?? randomUUID(),
        tokenHash: randomBytes(32).toString('hex'),
        activeStoreId: options.activeStoreId === undefined ? store.id : options.activeStoreId,
        createdAt,
        expiresAt,
      },
      select: { id: true, familyId: true, activeStoreId: true, expiresAt: true },
    });
    createdSessions.add(session.id);
    return { store, user, session };
  }

  async function createRotationTarget(userId: string, storeId: string | null) {
    const input = {
      userId,
      familyId: randomUUID(),
      tokenHash: randomBytes(32).toString('hex'),
      activeStoreId: storeId,
      expiresAt: new Date(Date.now() + 60_000),
    };
    return { input };
  }

  it('returns login fields, lockout fields and membership store status', async () => {
    const { user, store } = await fixture();
    await testApp.prisma.user.update({
      where: { id: user.id },
      data: { failedLoginCount: 2, lockedUntil: new Date(Date.now() + 5000) },
    });
    const identity = await repository.findLoginIdentityByEmail(`${user.id}@example.test`);
    expect(identity).toBeNull();
    const email = (
      await testApp.prisma.user.findUniqueOrThrow({
        where: { id: user.id },
        select: { email: true },
      })
    ).email;
    const result = await repository.findLoginIdentityByEmail(email);
    expect(result).toMatchObject({
      id: user.id,
      failedLoginCount: 2,
      memberships: [{ storeId: store.id, store: { status: 'ACTIVE' } }],
    });
    expect(result).toHaveProperty('passwordHash');
  });

  it('returns the guard snapshot only for a live session, matching user and active-store membership', async () => {
    const { user, store, session } = await fixture();
    const snapshot = await repository.findGuardSnapshot(session.id, user.id, store.id);
    expect(snapshot).toMatchObject({
      userId: user.id,
      activeStoreId: store.id,
      user: { id: user.id, memberships: [{ role: 'OWNER' }] },
      store: { id: store.id, status: 'ACTIVE' },
    });
    expect(snapshot).not.toHaveProperty('user.passwordHash');
    expect(await repository.findGuardSnapshot(session.id, randomUUID(), store.id)).toBeNull();
    await testApp.prisma.staffSession.update({
      where: { id: session.id },
      data: { revokedAt: new Date() },
    });
    expect(
      (await repository.findGuardSnapshot(session.id, user.id, store.id))?.revokedAt,
    ).not.toBeNull();
    const expired = await fixture({ expired: true });
    expect(
      (
        await repository.findGuardSnapshot(expired.session.id, expired.user.id, expired.store.id)
      )?.expiresAt.getTime(),
    ).toBeLessThan(Date.now());
    const noMembership = await fixture({ membership: false });
    expect(
      (
        await repository.findGuardSnapshot(
          noMembership.session.id,
          noMembership.user.id,
          noMembership.store.id,
        )
      )?.user.memberships,
    ).toEqual([]);
  });

  it('rotates a session once under concurrent attempts and rejects revoked or expired sessions', async () => {
    const { user, store, session } = await fixture();
    const targets = await Promise.all([
      createRotationTarget(user.id, store.id),
      createRotationTarget(user.id, store.id),
    ]);
    const wins = await Promise.all(
      targets.map(({ input }) => repository.rotateSession(session.id, new Date(), input)),
    );
    expect([...wins].sort()).toEqual([0, 1]);
    expect(
      await testApp.prisma.staffSession.count({
        where: { id: session.id, usedAt: { not: null } },
      }),
    ).toBe(1);
    const winner = targets[wins.findIndex((count) => count === 1)]!;
    const loser = targets[wins.findIndex((count) => count === 0)]!;
    expect(
      await testApp.prisma.staffSession.count({ where: { tokenHash: winner.input.tokenHash } }),
    ).toBe(1);
    expect(
      await testApp.prisma.staffSession.count({ where: { tokenHash: loser.input.tokenHash } }),
    ).toBe(0);
    const revoked = await fixture();
    await testApp.prisma.staffSession.update({
      where: { id: revoked.session.id },
      data: { revokedAt: new Date() },
    });
    expect(await repository.rotateSession(revoked.session.id, new Date(), targets[0]!.input)).toBe(
      0,
    );
    const expired = await fixture({ expired: true });
    expect(await repository.rotateSession(expired.session.id, new Date(), targets[0]!.input)).toBe(
      0,
    );
  });

  it('revokes all unrevoked rows in one family and one selected session id', async () => {
    const first = await fixture({ familyId: randomUUID() });
    const familyPeer = await fixture({ familyId: first.session.familyId });
    const otherFamily = await fixture();
    expect(await repository.revokeFamily(first.session.familyId, new Date())).toBe(2);
    expect(
      (
        await testApp.prisma.staffSession.findUniqueOrThrow({
          where: { id: otherFamily.session.id },
        })
      ).revokedAt,
    ).toBeNull();
    const count = await repository.revokeSession(otherFamily.session.id, new Date());
    expect(count).toBe(1);
    expect(
      (
        await testApp.prisma.staffSession.findUniqueOrThrow({
          where: { id: familyPeer.session.id },
        })
      ).revokedAt,
    ).not.toBeNull();
  });

  it('creates sessions with hash, family, expiry and nullable active store; rejects duplicate hashes', async () => {
    const { user, store } = await fixture({ activeStoreId: null });
    const familyId = randomUUID();
    const tokenHash = randomUUID().replaceAll('-', '').padEnd(64, 'c').slice(0, 64);
    const expiresAt = new Date(Date.now() + 120_000);
    const created = await repository.createSession({
      userId: user.id,
      familyId,
      tokenHash,
      activeStoreId: null,
      expiresAt,
    });
    createdSessions.add(created.id);
    expect(created).toMatchObject({ expiresAt, activeStoreId: null });
    await expect(
      testApp.prisma.staffSession.findUniqueOrThrow({ where: { id: created.id } }),
    ).resolves.toMatchObject({ tokenHash, familyId, activeStoreId: null, expiresAt });
    await expect(
      repository.createSession({
        userId: user.id,
        familyId,
        tokenHash,
        activeStoreId: store.id,
        expiresAt,
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('lists only the requested user memberships, including store status', async () => {
    const first = await fixture();
    const second = await fixture();
    await testApp.prisma.membership.create({
      data: { userId: first.user.id, storeId: second.store.id, role: 'STAFF' },
    });
    const list = await repository.findMemberships(first.user.id);
    expect(list).toHaveLength(2);
    expect(list.every((membership) => membership.store.status === 'ACTIVE')).toBe(true);
    expect(list).not.toContainEqual(expect.objectContaining({ userId: second.user.id }));
  });
});
