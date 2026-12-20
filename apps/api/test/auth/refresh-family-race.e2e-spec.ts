import request from 'supertest';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { PrismaService } from '../../src/infra/database/prisma.service.js';
import { StaffSessionService } from '../../src/common/auth/staff-session.service.js';
import { StaffIdentityRepository } from '../../src/infra/database/staff-identity.repository.js';
import { TenantDbService } from '../../src/infra/database/tenant-db.service.js';
import { hashRefreshToken } from '../../src/common/auth/refresh-token.js';
import {
  cleanupAuthStores,
  createAuthStoreFixture,
  registerCustomer,
  STRONG_PASSWORD,
  uniqueEmail,
  type AuthStoreFixture,
} from './auth-fixtures.js';
import { startAuthTestApplication } from './auth-e2e-setup.js';

const lockName = (audience: 'customer' | 'staff', familyId: string) =>
  `stage3:${audience}:${familyId}`;

async function waitForLockWait(
  monitor: Client,
  queryFragment?: string,
  minimumWaiters = 1,
): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const result = await monitor.query<{ query: string; wait_event: string | null }>(
      `select query, wait_event from pg_stat_activity
       where datname = current_database() and pid <> pg_backend_pid()
         and state = 'active' and wait_event_type = 'Lock'
         and ($2::boolean is false or wait_event = 'advisory')
         and ($1::text is null or query ilike $1)`,
      [queryFragment ? `%${queryFragment}%` : null, queryFragment !== undefined],
    );
    if (result.rows.length >= minimumWaiters) {
      console.info('observed postgres lock waiter', result.rows);
      return;
    }
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  const activity = await monitor.query<{
    query: string;
    wait_event_type: string | null;
    wait_event: string | null;
  }>(
    "select query, wait_event_type, wait_event from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid() and state = 'active'",
  );
  console.info('activity at lock wait timeout', activity.rows);
  throw new Error(`Timed out waiting for PostgreSQL lock wait on ${queryFragment}.`);
}

describe('refresh family revocation race', () => {
  vi.setConfig({ testTimeout: 30_000 });
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let staffSessions: StaffSessionService;
  let staffIdentity: StaffIdentityRepository;
  let close: (() => Promise<void>) | undefined;
  let monitor: Client;
  let store: AuthStoreFixture;
  const staffUsers = new Set<string>();
  const lockNames = new Set<string>();

  beforeAll(async () => {
    const started = await startAuthTestApplication();
    app = started.app;
    prisma = started.prisma;
    staffSessions = app.get(StaffSessionService);
    staffIdentity = app.get(StaffIdentityRepository);
    close = started.close;
    monitor = new Client({ connectionString: process.env.DATABASE_URL });
    await monitor.connect();
    await monitor.query(
      'DROP TRIGGER IF EXISTS stage3_customer_refresh_insert_gate ON customer_sessions',
    );
    await monitor.query(
      'DROP TRIGGER IF EXISTS stage3_staff_refresh_insert_gate ON staff_sessions',
    );
    await monitor.query(
      'CREATE TABLE IF NOT EXISTS stage3_refresh_insert_gates (family_key text PRIMARY KEY)',
    );
    await monitor.query('DELETE FROM stage3_refresh_insert_gates');
    await monitor.query(`
      CREATE OR REPLACE FUNCTION stage3_wait_for_refresh_family_gate() RETURNS trigger
      LANGUAGE plpgsql AS $$
      DECLARE v_family_key text;
      BEGIN
        v_family_key := TG_ARGV[0] || ':' || NEW.family_id::text;
        IF EXISTS (SELECT 1 FROM stage3_refresh_insert_gates WHERE stage3_refresh_insert_gates.family_key = v_family_key) THEN
          PERFORM pg_advisory_xact_lock(hashtextextended('stage3:' || v_family_key, 0));
        END IF;
        RETURN NEW;
      END;
      $$
    `);
    await monitor.query(`
      CREATE TRIGGER stage3_customer_refresh_insert_gate
      BEFORE INSERT ON customer_sessions FOR EACH ROW
      EXECUTE FUNCTION stage3_wait_for_refresh_family_gate('customer')
    `);
    await monitor.query(`
      CREATE TRIGGER stage3_staff_refresh_insert_gate
      BEFORE INSERT ON staff_sessions FOR EACH ROW
      EXECUTE FUNCTION stage3_wait_for_refresh_family_gate('staff')
    `);
    store = await createAuthStoreFixture(prisma);
  });

  afterAll(async () => {
    try {
      for (const key of lockNames) {
        await monitor.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [key]);
      }
      await monitor.query(
        'DROP TRIGGER IF EXISTS stage3_customer_refresh_insert_gate ON customer_sessions',
      );
      await monitor.query(
        'DROP TRIGGER IF EXISTS stage3_staff_refresh_insert_gate ON staff_sessions',
      );
      await monitor.query('DROP FUNCTION IF EXISTS stage3_wait_for_refresh_family_gate()');
      await monitor.query('DROP TABLE IF EXISTS stage3_refresh_insert_gates');
      if (staffUsers.size) {
        await prisma.staffSession.deleteMany({ where: { userId: { in: [...staffUsers] } } });
        await prisma.membership.deleteMany({ where: { userId: { in: [...staffUsers] } } });
        await prisma.user.deleteMany({ where: { id: { in: [...staffUsers] } } });
      }
      if (store) await cleanupAuthStores(prisma, [store]);
    } finally {
      await monitor.end();
      await close?.();
    }
  });

  async function lockReplacement(audience: 'customer' | 'staff', familyId: string) {
    const key = lockName(audience, familyId);
    lockNames.add(key);
    await monitor.query('INSERT INTO stage3_refresh_insert_gates (family_key) VALUES ($1)', [
      `${audience}:${familyId}`,
    ]);
    await monitor.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [key]);
    const gates = await monitor.query(
      'SELECT family_key FROM stage3_refresh_insert_gates WHERE family_key = $1',
      [`${audience}:${familyId}`],
    );
    console.info('armed insert gate', { audience, gateCount: gates.rowCount });
    return async () => {
      await monitor.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [key]);
      await monitor.query('DELETE FROM stage3_refresh_insert_gates WHERE family_key = $1', [
        `${audience}:${familyId}`,
      ]);
      lockNames.delete(key);
    };
  }

  async function driveFamilyRace(
    audience: 'customer' | 'staff',
    refreshToken: string,
    familyId: string,
    refresh: () => Promise<{ status: number; body: Record<string, unknown> }>,
    logout: () => Promise<{ status: number; body: Record<string, unknown> }>,
    table: 'customerSession' | 'staffSession',
  ) {
    const release = await lockReplacement(audience, familyId);
    let refreshPromise: ReturnType<typeof refresh> | undefined;
    let logoutPromise: ReturnType<typeof logout> | undefined;
    const tableName = table === 'customerSession' ? 'customer_sessions' : 'staff_sessions';
    try {
      refreshPromise = Promise.resolve(refresh());
      void refreshPromise.then((result) =>
        console.info('refresh completed before gate observation', {
          audience,
          status: result.status,
          errorCode: (result.body.error as { code?: string } | undefined)?.code ?? null,
        }),
      );
      await waitForLockWait(monitor, `INSERT%${tableName}`);
      logoutPromise = Promise.resolve(logout());
      await waitForLockWait(monitor, undefined, 2);
      await release();
      const [refreshResponse, logoutResponse] = await Promise.all([refreshPromise, logoutPromise]);
      const rows =
        table === 'customerSession'
          ? await prisma.customerSession.findMany({
              where: { familyId },
              orderBy: { createdAt: 'asc' },
              select: { familyId: true, createdAt: true, usedAt: true, revokedAt: true },
            })
          : await prisma.staffSession.findMany({
              where: { familyId },
              orderBy: { createdAt: 'asc' },
              select: { familyId: true, createdAt: true, usedAt: true, revokedAt: true },
            });
      const evidence = {
        audience,
        refresh: {
          status: refreshResponse.status,
          code: (refreshResponse.body.error as { code?: string } | undefined)?.code ?? null,
        },
        logout: {
          status: logoutResponse.status,
          code: (logoutResponse.body.error as { code?: string } | undefined)?.code ?? null,
        },
        familyRows: rows,
      };
      console.info('deterministic refresh/logout race evidence', evidence);
      return { refreshResponse, logoutResponse, rows };
    } finally {
      await release();
      await Promise.allSettled(
        [refreshPromise, logoutPromise].filter(Boolean) as Promise<unknown>[],
      );
    }
  }

  async function expectAccessRejected(
    audience: 'customer' | 'staff',
    token: string,
  ): Promise<void> {
    const result =
      audience === 'customer'
        ? await request(app.getHttpServer())
            .get('/v1/customer/me')
            .set('X-Store-Key', store.key)
            .set('Authorization', `Bearer ${token}`)
        : await request(app.getHttpServer())
            .get('/v1/staff/auth/me')
            .set('Authorization', `Bearer ${token}`);
    expect(result.status).toBe(401);
    expect((result.body.error as { code?: string } | undefined)?.code).toBe('INVALID_ACCESS_TOKEN');
  }

  it('customer refresh cannot insert a live session after family logout', async () => {
    const registered = await registerCustomer(app, store, { email: uniqueEmail() }).expect(201);
    const token = registered.body.refreshToken as string;
    const session = await prisma.customerSession.findUniqueOrThrow({
      where: { tokenHash: hashRefreshToken(token, process.env.REFRESH_TOKEN_PEPPER!) },
      select: { familyId: true },
    });
    const outcome = await driveFamilyRace(
      'customer',
      token,
      session.familyId,
      () =>
        request(app.getHttpServer())
          .post('/v1/customer/auth/refresh')
          .set('X-Store-Key', store.key)
          .send({ refreshToken: token }),
      () =>
        request(app.getHttpServer())
          .post('/v1/customer/auth/logout')
          .set('X-Store-Key', store.key)
          .send({ refreshToken: token }),
      'customerSession',
    );
    expect(outcome.refreshResponse.status).toBe(200);
    expect(outcome.logoutResponse.status).toBe(204);
    expect(outcome.rows.every((row) => row.revokedAt !== null)).toBe(true);
    await expectAccessRejected('customer', outcome.refreshResponse.body.accessToken as string);
  });

  it('staff refresh cannot insert a live session after family logout', async () => {
    const user = await prisma.user.create({
      data: {
        email: `race-${uniqueEmail()}`,
        passwordHash: 'already-hashed-test-value',
        name: 'Race staff',
        memberships: { create: { storeId: store.id, role: 'OWNER' } },
      },
      select: { id: true },
    });
    staffUsers.add(user.id);
    const pair = await staffSessions.create(user.id, store.id);
    const session = await prisma.staffSession.findUniqueOrThrow({
      where: { tokenHash: hashRefreshToken(pair.refreshToken, process.env.REFRESH_TOKEN_PEPPER!) },
      select: { familyId: true },
    });
    const outcome = await driveFamilyRace(
      'staff',
      pair.refreshToken,
      session.familyId,
      () =>
        request(app.getHttpServer())
          .post('/v1/staff/auth/refresh')
          .send({ refreshToken: pair.refreshToken }),
      () =>
        request(app.getHttpServer())
          .post('/v1/staff/auth/logout')
          .send({ refreshToken: pair.refreshToken }),
      'staffSession',
    );
    expect(outcome.refreshResponse.status).toBe(200);
    expect(outcome.logoutResponse.status).toBe(204);
    expect(outcome.rows.every((row) => row.revokedAt !== null)).toBe(true);
    await expectAccessRejected('staff', outcome.refreshResponse.body.accessToken as string);
  });

  it('customer refresh rejects a session revoked after its initial read', async () => {
    const principal = await registerCustomer(app, store, { email: uniqueEmail() }).expect(201);
    const refreshToken = principal.body.refreshToken as string;
    const tokenHash = hashRefreshToken(refreshToken, process.env.REFRESH_TOKEN_PEPPER!);
    const session = await prisma.customerSession.findUniqueOrThrow({
      where: { tokenHash },
      select: { familyId: true },
    });
    const tenantDb = app.get(TenantDbService);
    const originalTransaction = tenantDb.transaction.bind(tenantDb);
    let held = false;
    let signalReadComplete!: () => void;
    let resumeRefresh!: () => void;
    const refreshReachedTransaction = new Promise<void>((resolve) => {
      signalReadComplete = resolve;
    });
    const resume = new Promise<void>((resolve) => {
      resumeRefresh = resolve;
    });
    const transactionSpy = vi
      .spyOn(tenantDb, 'transaction')
      .mockImplementation(async (callback, options) => {
        if (!held) {
          held = true;
          signalReadComplete();
          await resume;
        }
        return originalTransaction(callback, options);
      });
    try {
      const refreshing = Promise.resolve(
        request(app.getHttpServer())
          .post('/v1/customer/auth/refresh')
          .set('X-Store-Key', store.key)
          .send({ refreshToken }),
      );
      await refreshReachedTransaction;
      const logout = await request(app.getHttpServer())
        .post('/v1/customer/auth/logout')
        .set('X-Store-Key', store.key)
        .send({ refreshToken });
      expect(logout.status).toBe(204);
      resumeRefresh();
      const response = await refreshing;
      expect(response.status).toBe(401);
      expect((response.body.error as { code?: string } | undefined)?.code).toBe(
        'INVALID_REFRESH_TOKEN',
      );
      const rows = await prisma.customerSession.findMany({
        where: { familyId: session.familyId },
        orderBy: { createdAt: 'asc' },
        select: { createdAt: true, usedAt: true, revokedAt: true },
      });
      console.info('logout-before-refresh-write evidence', {
        logout: logout.status,
        refresh: response.status,
        familyRows: rows,
      });
      expect(rows).toHaveLength(1);
      expect(rows[0]?.revokedAt).not.toBeNull();
      const access = await request(app.getHttpServer())
        .get('/v1/customer/me')
        .set('X-Store-Key', store.key)
        .set('Authorization', `Bearer ${principal.body.accessToken as string}`);
      expect(access.status).toBe(401);
      expect((access.body.error as { code?: string } | undefined)?.code).toBe(
        'INVALID_ACCESS_TOKEN',
      );
    } finally {
      resumeRefresh();
      transactionSpy.mockRestore();
    }
  });

  it('logout-all revokes a family whose replacement refresh is in flight', async () => {
    const principal = await registerCustomer(app, store, { email: uniqueEmail() }).expect(201);
    const other = await request(app.getHttpServer())
      .post('/v1/customer/auth/login')
      .set('X-Store-Key', store.key)
      .send({ email: principal.body.customer.email, password: STRONG_PASSWORD })
      .expect(200);
    const refreshToken = other.body.refreshToken as string;
    const session = await prisma.customerSession.findUniqueOrThrow({
      where: { tokenHash: hashRefreshToken(refreshToken, process.env.REFRESH_TOKEN_PEPPER!) },
      select: { familyId: true },
    });
    const outcome = await driveFamilyRace(
      'customer',
      refreshToken,
      session.familyId,
      () =>
        request(app.getHttpServer())
          .post('/v1/customer/auth/refresh')
          .set('X-Store-Key', store.key)
          .send({ refreshToken }),
      () =>
        request(app.getHttpServer())
          .post('/v1/customer/auth/logout-all')
          .set('X-Store-Key', store.key)
          .set('Authorization', `Bearer ${principal.body.accessToken}`),
      'customerSession',
    );
    const sessions = await prisma.customerSession.findMany({
      where: { customerId: principal.body.customer.id },
      select: { familyId: true, revokedAt: true },
    });
    console.info('logout-all final customer sessions', sessions);
    expect(outcome.logoutResponse.status).toBe(204);
    expect(sessions.every((row) => row.revokedAt !== null)).toBe(true);
    await expectAccessRejected('customer', outcome.refreshResponse.body.accessToken as string);
  });

  it('reuse detection revokes the family while the newest token is rotating', async () => {
    const principal = await registerCustomer(app, store, { email: uniqueEmail() }).expect(201);
    const newest = await request(app.getHttpServer())
      .post('/v1/customer/auth/refresh')
      .set('X-Store-Key', store.key)
      .send({ refreshToken: principal.body.refreshToken })
      .expect(200);
    const oldHash = hashRefreshToken(
      principal.body.refreshToken as string,
      process.env.REFRESH_TOKEN_PEPPER!,
    );
    await prisma.customerSession.update({
      where: { tokenHash: oldHash },
      data: { usedAt: new Date(Date.now() - 20_000) },
    });
    const latestRow = await prisma.customerSession.findUniqueOrThrow({
      where: {
        tokenHash: hashRefreshToken(
          newest.body.refreshToken as string,
          process.env.REFRESH_TOKEN_PEPPER!,
        ),
      },
      select: { familyId: true },
    });
    const outcome = await driveFamilyRace(
      'customer',
      newest.body.refreshToken as string,
      latestRow.familyId,
      () =>
        request(app.getHttpServer())
          .post('/v1/customer/auth/refresh')
          .set('X-Store-Key', store.key)
          .send({ refreshToken: newest.body.refreshToken }),
      () =>
        request(app.getHttpServer())
          .post('/v1/customer/auth/refresh')
          .set('X-Store-Key', store.key)
          .send({ refreshToken: principal.body.refreshToken }),
      'customerSession',
    );
    expect(outcome.logoutResponse.status).toBe(401);
    expect((outcome.logoutResponse.body.error as { code?: string }).code).toBe(
      'INVALID_REFRESH_TOKEN',
    );
    expect(outcome.rows.every((row) => row.revokedAt !== null)).toBe(true);
    await expectAccessRejected('customer', outcome.refreshResponse.body.accessToken as string);
  });

  it('password change revokes another family whose replacement refresh is in flight', async () => {
    const principal = await registerCustomer(app, store, { email: uniqueEmail() }).expect(201);
    const other = await request(app.getHttpServer())
      .post('/v1/customer/auth/login')
      .set('X-Store-Key', store.key)
      .send({ email: principal.body.customer.email, password: STRONG_PASSWORD })
      .expect(200);
    const otherRefresh = other.body.refreshToken as string;
    const otherSession = await prisma.customerSession.findUniqueOrThrow({
      where: { tokenHash: hashRefreshToken(otherRefresh, process.env.REFRESH_TOKEN_PEPPER!) },
      select: { familyId: true },
    });
    const outcome = await driveFamilyRace(
      'customer',
      otherRefresh,
      otherSession.familyId,
      () =>
        request(app.getHttpServer())
          .post('/v1/customer/auth/refresh')
          .set('X-Store-Key', store.key)
          .send({ refreshToken: otherRefresh }),
      () =>
        request(app.getHttpServer())
          .post('/v1/customer/auth/change-password')
          .set('X-Store-Key', store.key)
          .set('Authorization', `Bearer ${principal.body.accessToken}`)
          .send({ currentPassword: STRONG_PASSWORD, newPassword: 'Next-Strong-Passphrase-481!' }),
      'customerSession',
    );
    const current = await prisma.customerSession.findUniqueOrThrow({
      where: {
        tokenHash: hashRefreshToken(
          principal.body.refreshToken as string,
          process.env.REFRESH_TOKEN_PEPPER!,
        ),
      },
      select: { familyId: true },
    });
    const activeOther = await prisma.customerSession.findMany({
      where: {
        customerId: principal.body.customer.id,
        familyId: { not: current.familyId },
        revokedAt: null,
      },
      select: { familyId: true, createdAt: true, usedAt: true, revokedAt: true },
    });
    console.info('password-change final non-current active sessions', activeOther);
    expect(outcome.logoutResponse.status).toBe(204);
    expect(activeOther).toEqual([]);
    await expectAccessRejected('customer', outcome.refreshResponse.body.accessToken as string);
  });

  it('staff refresh rechecks membership after the session read', async () => {
    const user = await prisma.user.create({
      data: {
        email: `scope-race-${uniqueEmail()}`,
        passwordHash: 'already-hashed-test-value',
        name: 'Scope refresh staff',
        memberships: { create: { storeId: store.id, role: 'OWNER' } },
      },
      select: { id: true },
    });
    staffUsers.add(user.id);
    const pair = await staffSessions.create(user.id, store.id);
    const tokenHash = hashRefreshToken(pair.refreshToken, process.env.REFRESH_TOKEN_PEPPER!);
    let signalRead!: () => void;
    let releaseRead!: () => void;
    let held = false;
    const readReached = new Promise<void>((resolve) => {
      signalRead = resolve;
    });
    const resumeRead = new Promise<void>((resolve) => {
      releaseRead = resolve;
    });
    const originalLookup = staffIdentity.findSessionByTokenHash.bind(staffIdentity);
    const lookupSpy = vi
      .spyOn(staffIdentity, 'findSessionByTokenHash')
      .mockImplementation(async (hash) => {
        const session = await originalLookup(hash);
        if (hash === tokenHash && !held) {
          held = true;
          signalRead();
          await resumeRead;
        }
        return session;
      });
    try {
      const refreshing = request(app.getHttpServer())
        .post('/v1/staff/auth/refresh')
        .send({ refreshToken: pair.refreshToken });
      const responsePromise = Promise.resolve(refreshing);
      await readReached;
      await prisma.membership.deleteMany({ where: { userId: user.id, storeId: store.id } });
      releaseRead();
      const response = await responsePromise;
      expect(response.status).toBe(200);
      const replacement = await prisma.staffSession.findUniqueOrThrow({
        where: {
          tokenHash: hashRefreshToken(
            response.body.refreshToken as string,
            process.env.REFRESH_TOKEN_PEPPER!,
          ),
        },
        select: { activeStoreId: true },
      });
      expect(replacement.activeStoreId).toBeNull();
      const me = await request(app.getHttpServer())
        .get('/v1/staff/auth/me')
        .set('Authorization', `Bearer ${response.body.accessToken as string}`)
        .expect(200);
      expect(me.body.activeStore).toBeNull();
    } finally {
      releaseRead();
      lookupSpy.mockRestore();
    }
  });

  it('serializes two multi-family revocations without deadlock', async () => {
    const principal = await registerCustomer(app, store, { email: uniqueEmail() }).expect(201);
    await request(app.getHttpServer())
      .post('/v1/customer/auth/login')
      .set('X-Store-Key', store.key)
      .send({ email: principal.body.customer.email, password: STRONG_PASSWORD })
      .expect(200);
    await request(app.getHttpServer())
      .post('/v1/customer/auth/login')
      .set('X-Store-Key', store.key)
      .send({ email: principal.body.customer.email, password: STRONG_PASSWORD })
      .expect(200);
    const [logoutAll, passwordChange] = await Promise.all([
      request(app.getHttpServer())
        .post('/v1/customer/auth/logout-all')
        .set('X-Store-Key', store.key)
        .set('Authorization', `Bearer ${principal.body.accessToken}`),
      request(app.getHttpServer())
        .post('/v1/customer/auth/change-password')
        .set('X-Store-Key', store.key)
        .set('Authorization', `Bearer ${principal.body.accessToken}`)
        .send({ currentPassword: STRONG_PASSWORD, newPassword: 'Next-Strong-Passphrase-481!' }),
    ]);
    expect(logoutAll.status).toBe(204);
    expect(passwordChange.status).toBe(204);
    const sessions = await prisma.customerSession.findMany({
      where: { customerId: principal.body.customer.id },
      select: { familyId: true, revokedAt: true },
    });
    console.info('parallel multi-family revocation final sessions', sessions);
    expect(sessions).toHaveLength(3);
    expect(sessions.every((session) => session.revokedAt !== null)).toBe(true);
  });

  it('uses READ COMMITTED transactions for family serialization', async () => {
    const isolation = await prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{ transaction_isolation: string }>
      >`SHOW transaction_isolation`;
      return rows[0]?.transaction_isolation;
    });
    expect(isolation).toBe('read committed');
  });
});
