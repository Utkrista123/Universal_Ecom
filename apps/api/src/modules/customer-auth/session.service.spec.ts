import { describe, expect, it, vi } from 'vitest';
import { TenantContextService } from '../../common/tenancy/tenant-context.js';
import { SessionService } from './session.service.js';

const customer = {
  id: '0193d5e0-6c48-7c22-84a1-923100000002',
  email: 't-user@example.test',
  name: 'Test User',
  status: 'ACTIVE',
};
const store = {
  id: '0193d5e0-6c48-7c22-84a1-923100000001',
  slug: 't-test',
  name: 'Test',
  status: 'ACTIVE' as const,
  currency: 'NPR',
  timezone: 'UTC',
  defaultLocale: 'en',
  settings: {
    contactEmail: null,
    contactPhone: null,
    primaryColor: null,
    logoUrl: null,
    supportedLocales: ['en'],
  },
};

function createService() {
  const rows = new Map<string, Record<string, unknown>>();
  let nextId = 3;
  const create = vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
    const row = {
      id: `0193d5e0-6c48-7c22-84a1-92310000000${nextId++}`,
      createdAt: new Date(),
      usedAt: null,
      revokedAt: null,
      ...data,
    };
    rows.set(row.id as string, row);
    return row;
  });
  const findUnique = vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
    if (where.id) return rows.get(where.id as string) ?? null;
    return [...rows.values()].find((row) => row.tokenHash === where.tokenHash) ?? null;
  });
  const updateMany = vi.fn(
    async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
      const row = rows.get(where.id as string);
      if (
        !row ||
        row.usedAt !== null ||
        row.revokedAt !== null ||
        (row.expiresAt as Date) <= new Date()
      )
        return { count: 0 };
      Object.assign(row, data);
      return { count: 1 };
    },
  );
  const revokeMany = vi.fn(
    async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
      let count = 0;
      for (const row of rows.values())
        if (row.familyId === where.familyId && row.revokedAt === null) {
          Object.assign(row, data);
          count++;
        }
      return { count };
    },
  );
  const tx = {
    customerSession: {
      create,
      findUnique,
      updateMany: vi.fn(async (args) => {
        if ('familyId' in args.where) return revokeMany(args);
        return updateMany(args);
      }),
    },
  };
  const context = new TenantContextService();
  const tenantDb = {
    get db() {
      return {
        customerSession: { findUnique, updateMany: revokeMany },
        customer: { findUnique: vi.fn().mockResolvedValue(customer) },
      };
    },
    transaction: (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
  };
  const tokens = {
    signCustomerAccessToken: vi.fn(async ({ sessionId }: { sessionId: string }) => ({
      token: `access-${sessionId}`,
      expiresAt: new Date(Date.now() + 60_000),
    })),
  };
  const config = {
    settings: { REFRESH_TOKEN_PEPPER: 'pepper-for-tests-at-least-16', REFRESH_TOKEN_TTL_DAYS: 30 },
  };
  const logger = { warn: vi.fn() };
  const service = new SessionService(
    tenantDb as never,
    context,
    config as never,
    tokens as never,
    logger as never,
  );
  return { service, context, rows, logger, findUnique };
}

describe('SessionService refresh rotation', () => {
  it.each(['x', 'not-a-refresh-token'])(
    'rejects malformed token %s before database access',
    async (token) => {
      const { service, findUnique } = createService();
      await expect(service.refresh(token)).rejects.toMatchObject({
        errorCode: 'INVALID_REFRESH_TOKEN',
      });
      expect(findUnique).not.toHaveBeenCalled();
    },
  );

  it('rejects malformed logout token before database access', async () => {
    const { service, findUnique } = createService();
    await expect(service.revokeFamilyByToken('not-a-refresh-token')).rejects.toMatchObject({
      errorCode: 'INVALID_REFRESH_TOKEN',
    });
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('rotates a refresh token and permits exactly one parallel winner', async () => {
    const { service, context } = createService();
    await context.runWithContext(async () => {
      context.setStore(store);
      const first = await service.create(customer);
      const results = await Promise.allSettled([
        service.refresh(first.refreshToken),
        service.refresh(first.refreshToken),
      ]);
      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
      const winner = results.find((result) => result.status === 'fulfilled');
      if (winner?.status !== 'fulfilled') throw new Error('Expected a refresh winner.');
      await expect(service.refresh(winner.value.refreshToken)).resolves.toMatchObject({
        tokenType: 'Bearer',
      });
    });
  });

  it('revokes the family for reuse after the grace window', async () => {
    const { service, context, rows, logger } = createService();
    await context.runWithContext(async () => {
      context.setStore(store);
      const first = await service.create(customer);
      const second = await service.refresh(first.refreshToken);
      const firstRow = [...rows.values()].find((row) => row.tokenHash && row.usedAt) as Record<
        string,
        unknown
      >;
      firstRow.usedAt = new Date(Date.now() - 11_000);
      await expect(service.refresh(first.refreshToken)).rejects.toMatchObject({
        errorCode: 'INVALID_REFRESH_TOKEN',
      });
      await expect(service.refresh(second.refreshToken)).rejects.toMatchObject({
        errorCode: 'INVALID_REFRESH_TOKEN',
      });
      expect(logger.warn).toHaveBeenCalled();
    });
  });

  it('does not revoke the family for reuse inside the grace window', async () => {
    const { service, context, rows } = createService();
    await context.runWithContext(async () => {
      context.setStore(store);
      const first = await service.create(customer);
      const second = await service.refresh(first.refreshToken);
      await expect(service.refresh(first.refreshToken)).rejects.toMatchObject({
        errorCode: 'INVALID_REFRESH_TOKEN',
      });
      expect(
        [...rows.values()].every((row) => row.revokedAt === undefined || row.revokedAt === null),
      ).toBe(true);
      await expect(service.refresh(second.refreshToken)).resolves.toMatchObject({
        tokenType: 'Bearer',
      });
    });
  });

  it.each(['expired', 'revoked', 'unknown store token'] as const)(
    'rejects an %s refresh token',
    async (condition) => {
      const { service, context, rows } = createService();
      await context.runWithContext(async () => {
        context.setStore(store);
        const pair = await service.create(customer);
        const row = [...rows.values()][0];
        if (!row) throw new Error('Expected a refresh session fixture.');
        if (condition === 'expired') row.expiresAt = new Date(Date.now() - 1000);
        if (condition === 'revoked') row.revokedAt = new Date();
        if (condition === 'unknown store token') {
          await expect(service.refresh('rt_aaaaaaaaaaaaaaaaaaaaaaaaaaaa')).rejects.toMatchObject({
            errorCode: 'INVALID_REFRESH_TOKEN',
          });
        } else {
          await expect(service.refresh(pair.refreshToken)).rejects.toMatchObject({
            errorCode: 'INVALID_REFRESH_TOKEN',
          });
        }
      });
    },
  );
});
