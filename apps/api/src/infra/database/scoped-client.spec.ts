import { describe, expect, it, vi } from 'vitest';
import { runScopedQuery } from './scoped-client.js';

const tenantA = '0193d5e0-6c48-7c22-84a1-923100000001';
const tenantB = '0193d5e0-6c48-7c22-84a1-923100000002';
async function execute(operation: string, args: unknown): Promise<unknown> {
  const query = vi.fn(async (nextArgs: unknown) => nextArgs);
  const result = await runScopedQuery('StoreSettings', operation, args, query, () => tenantA);
  expect(query).toHaveBeenCalledOnce();
  return result;
}

describe('tenant-scoped Prisma query extension', () => {
  it.each(['findMany', 'findFirst', 'findFirstOrThrow', 'count', 'aggregate', 'groupBy'])(
    'adds an AND store filter for %s while preserving the existing where clause',
    async (operation) => {
      const result = await execute(operation, { where: { contactEmail: 'a@example.test' } });
      expect(result).toEqual({
        where: {
          AND: [{ contactEmail: 'a@example.test' }, { storeId: tenantA }],
        },
      });
    },
  );

  it.each(['updateMany', 'updateManyAndReturn', 'deleteMany'])(
    'scopes bulk operation %s',
    async (operation) => {
      const args = operation.startsWith('update')
        ? { data: { contactEmail: 'new@example.test' } }
        : {};
      const result = await execute(operation, args);
      expect(result).toMatchObject({ where: { storeId: tenantA } });
    },
  );

  it.each(['findUnique', 'findUniqueOrThrow', 'delete'])(
    'adds storeId to unique operation %s',
    async (operation) => {
      const result = await execute(operation, { where: { id: 'row-id' } });
      expect(result).toEqual({ where: { id: 'row-id', storeId: tenantA } });
    },
  );

  it('scopes update where and keeps its data unchanged', async () => {
    const result = await execute('update', {
      where: { id: 'row-id' },
      data: { contactEmail: 'next@example.test' },
    });
    expect(result).toEqual({
      where: { id: 'row-id', storeId: tenantA },
      data: { contactEmail: 'next@example.test' },
    });
  });

  it.each(['create', 'createMany', 'createManyAndReturn'])(
    'stamps storeId on %s rows',
    async (operation) => {
      const data =
        operation === 'create'
          ? { contactEmail: 'a@example.test' }
          : [
              { contactEmail: 'a@example.test' },
              { contactEmail: 'b@example.test', storeId: tenantA },
            ];
      const result = await execute(operation, { data });
      expect(result).toMatchObject({
        data: Array.isArray(data)
          ? [{ storeId: tenantA }, { storeId: tenantA }]
          : { storeId: tenantA },
      });
    },
  );

  it('scopes upsert where/create and keeps the update payload tenant-immutable', async () => {
    const result = await execute('upsert', {
      where: { id: 'row-id' },
      create: { contactEmail: 'a@example.test' },
      update: { contactEmail: 'b@example.test' },
    });
    expect(result).toEqual({
      where: { id: 'row-id', storeId: tenantA },
      create: { contactEmail: 'a@example.test', storeId: tenantA },
      update: { contactEmail: 'b@example.test' },
    });
  });

  it('rejects another storeId in filters and create data', async () => {
    await expect(execute('findMany', { where: { storeId: tenantB } })).rejects.toThrow(
      'The where clause storeId must match the current tenant.',
    );
    await expect(execute('create', { data: { storeId: tenantB } })).rejects.toThrow(
      'The create data storeId must match the current tenant.',
    );
    await expect(
      execute('createMany', { data: [{ storeId: tenantA }, { storeId: tenantB }] }),
    ).rejects.toThrow('The create data storeId must match the current tenant.');
  });

  it('rejects a foreign storeId in a plain CustomerSession create before querying Prisma', async () => {
    const query = vi.fn(async (args: unknown) => args);
    await expect(
      runScopedQuery(
        'CustomerSession',
        'create',
        { data: { storeId: tenantB } },
        query,
        () => tenantA,
      ),
    ).rejects.toThrow('The create data storeId must match the current tenant.');
    expect(query).not.toHaveBeenCalled();
  });

  it('rejects relation writes, nested writes, storeId changes, and unknown operations', async () => {
    await expect(
      execute('create', { data: { store: { connect: { id: tenantA } } } }),
    ).rejects.toThrow('Use storeId in create data; the store relation form is not allowed.');
    await expect(
      execute('create', { data: { nested: { connect: { id: 'row-id' } } } }),
    ).rejects.toThrow(
      'Nested writes are not allowed on tenant-scoped models. Write each model separately.',
    );
    await expect(
      execute('update', { where: { id: 'row-id' }, data: { storeId: tenantA } }),
    ).rejects.toThrow('Tenant-scoped updates cannot change storeId or the store relation.');
    await expect(execute('updateMany', { data: { storeId: tenantA } })).rejects.toThrow(
      'Tenant-scoped updates cannot change storeId or the store relation.',
    );
    await expect(
      execute('upsert', {
        where: { id: 'row-id' },
        create: { contactEmail: 'a@example.test' },
        update: { store: { connect: { id: tenantA } } },
      }),
    ).rejects.toThrow('Tenant-scoped updates cannot change storeId or the store relation.');
    await expect(
      execute('upsert', {
        where: { id: 'row-id' },
        create: { contactEmail: 'a@example.test' },
        update: { storeId: tenantA },
      }),
    ).rejects.toThrow('Tenant-scoped updates cannot change storeId or the store relation.');
    await expect(execute('findRaw', {})).rejects.toThrow(
      'Prisma operation findRaw is not allowed through the tenant-scoped client.',
    );
    await expect(
      runScopedQuery(
        'Store',
        'findMany',
        {},
        vi.fn(async () => undefined),
        () => tenantA,
      ),
    ).rejects.toThrow(
      'Model Store is not a store-owned model available through the scoped client.',
    );
  });
});
