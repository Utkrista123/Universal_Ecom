import { expect } from 'vitest';
import type { TenantDbClient } from '../../src/infra/database/tenant-db.service.js';
import type { StoreModelName } from '../../src/infra/database/scoped-client.js';
import type { PrismaService } from '../../src/infra/database/prisma.service.js';
import type { StoreOwnedFixture, TestStore } from './isolation-fixtures.js';

export interface IsolationCheckOptions {
  baseClient: PrismaService;
  clientForStore(storeId: string): TenantDbClient;
  fixtures: Partial<Record<StoreModelName, StoreOwnedFixture>>;
  storeA: TestStore;
  storeB: TestStore;
}

async function check(model: StoreModelName, name: string, run: () => Promise<void>): Promise<void> {
  try {
    await run();
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`${model} isolation check failed (${name}): ${detail}`, { cause: error });
  }
}

export async function checkModelIsolation(
  model: StoreModelName,
  { baseClient, clientForStore, fixtures, storeA, storeB }: IsolationCheckOptions,
): Promise<void> {
  const fixture = fixtures[model];
  if (!fixture) throw new Error(`No isolation fixture factory is registered for ${model}.`);

  const clientA = clientForStore(storeA.id);
  const clientB = clientForStore(storeB.id);
  const markerA = `${model}-${storeA.slug}`;
  const markerB = `${model}-${storeB.slug}`;
  let rowA: { id: string; expectedMarker: string } | undefined;
  let rowB: { id: string; expectedMarker: string } | undefined;

  try {
    await check(model, 'fixture creation succeeds for both stores', async () => {
      rowA = await fixture.create(clientA, storeA.id, markerA);
      rowB = await fixture.create(clientB, storeB.id, markerB);
    });
    if (!rowA || !rowB) throw new Error(`${model} fixture creation did not return both rows.`);
    const fixtureA = rowA;
    const fixtureB = rowB;
    const crossStoreRequest = {
      id: fixtureA.id,
      storeId: storeA.id,
      otherStoreId: storeB.id,
      marker: markerB,
    };

    await check(model, 'findMany filters the other store', async () =>
      expect(await fixture.run(clientB, 'findMany', crossStoreRequest)).toEqual([]),
    );
    await check(model, 'findFirst filters the other store', async () =>
      expect(await fixture.run(clientB, 'findFirst', crossStoreRequest)).toBeNull(),
    );
    await check(model, 'findUnique filters the other store', async () =>
      expect(await fixture.run(clientB, 'findUnique', crossStoreRequest)).toBeNull(),
    );
    await check(model, 'count filters the other store', async () =>
      expect(await fixture.run(clientB, 'count', crossStoreRequest)).toBe(0),
    );
    await check(model, 'aggregate filters the other store', async () =>
      expect(await fixture.run(clientB, 'aggregate', crossStoreRequest)).toMatchObject({
        _count: { _all: 0 },
      }),
    );
    await check(model, 'groupBy filters the other store', async () =>
      expect(await fixture.run(clientB, 'groupBy', crossStoreRequest)).toEqual([]),
    );

    await check(
      model,
      'update cannot touch the other store',
      async () => await expect(fixture.run(clientB, 'update', crossStoreRequest)).rejects.toThrow(),
    );
    await check(model, 'updateMany cannot touch the other store', async () =>
      expect(await fixture.run(clientB, 'updateMany', crossStoreRequest)).toMatchObject({
        count: 0,
      }),
    );
    await check(
      model,
      'delete cannot touch the other store',
      async () => await expect(fixture.run(clientB, 'delete', crossStoreRequest)).rejects.toThrow(),
    );
    await check(model, 'deleteMany cannot touch the other store', async () =>
      expect(await fixture.run(clientB, 'deleteMany', crossStoreRequest)).toMatchObject({
        count: 0,
      }),
    );
    if (model === 'StoreSettings') {
      await check(
        model,
        'upsert cannot touch the other store',
        async () =>
          await expect(fixture.run(clientB, 'upsert', crossStoreRequest)).rejects.toThrow(),
      );
    } else {
      const upsertMarker = fixture.freshMarker();
      let upsertId: string | undefined;
      try {
        await check(model, 'upsert remains confined to its store', async () => {
          const result = await fixture.run(clientB, 'upsert', {
            ...crossStoreRequest,
            marker: upsertMarker,
          });
          if (!result || typeof result !== 'object' || !('id' in result)) {
            throw new Error('Upsert did not return the created row id.');
          }
          upsertId = String(result.id);
          const row = await fixture.inspectUnscoped(baseClient, upsertId);
          expect(row?.storeId).toBe(storeB.id);
          expect(await fixture.marker(clientA, fixtureA.id)).toBe(fixtureA.expectedMarker);
        });
      } finally {
        if (upsertId && upsertId !== fixtureA.id && upsertId !== fixtureB.id) {
          await fixture.cleanupUnscoped(baseClient, upsertId);
        }
      }
    }

    await check(model, 'store sees exactly its own fixture row', async () => {
      const rows = await fixture.run(clientA, 'findMany', {
        storeId: storeA.id,
        marker: markerA,
        useStoreFilter: false,
      });
      expect(rows).toHaveLength(1);
      expect(
        await fixture.run(clientB, 'findMany', {
          storeId: storeB.id,
          marker: markerB,
          useStoreFilter: false,
        }),
      ).toHaveLength(1);
      expect(
        await fixture.run(clientB, 'count', {
          storeId: storeB.id,
          marker: markerB,
          useStoreFilter: false,
        }),
      ).toBe(1);
      expect(
        await fixture.run(clientA, 'count', {
          storeId: storeA.id,
          marker: markerA,
          useStoreFilter: false,
        }),
      ).toBe(1);
      expect(await fixture.run(clientA, 'findUnique', crossStoreRequest)).not.toBeNull();
      expect(await fixture.marker(clientA, fixtureA.id)).toBe(fixtureA.expectedMarker);
    });
    await check(
      model,
      'create rejects a different storeId',
      async () =>
        await expect(
          fixture.run(clientA, 'createMismatch', {
            ...crossStoreRequest,
            marker: fixture.freshMarker(),
          }),
        ).rejects.toThrow('create data storeId must match the current tenant'),
    );
    await check(
      model,
      'createMany rejects a different storeId',
      async () =>
        await expect(fixture.run(clientA, 'createManyMixed', crossStoreRequest)).rejects.toThrow(
          'create data storeId must match the current tenant',
        ),
    );
    await check(
      model,
      'updates cannot move rows between stores',
      async () =>
        await expect(fixture.run(clientA, 'move', crossStoreRequest)).rejects.toThrow(
          'cannot change storeId or the store relation',
        ),
    );
    await check(
      model,
      'relation form is rejected',
      async () =>
        await expect(fixture.run(clientA, 'relation', crossStoreRequest)).rejects.toThrow(
          'the store relation form is not allowed',
        ),
    );
    await check(
      model,
      'nested writes are rejected',
      async () =>
        await expect(fixture.run(clientA, 'nested', crossStoreRequest)).rejects.toThrow(
          'Nested writes are not allowed on tenant-scoped models',
        ),
    );
    await check(model, 'both stores retain their original rows', async () => {
      expect(await fixture.run(clientA, 'findUnique', crossStoreRequest)).not.toBeNull();
      expect(
        await fixture.run(clientB, 'findUnique', { ...crossStoreRequest, id: fixtureB.id }),
      ).not.toBeNull();
      expect(await fixture.marker(clientA, fixtureA.id)).toBe(fixtureA.expectedMarker);
      expect(await fixture.marker(clientB, fixtureB.id)).toBe(fixtureB.expectedMarker);
    });
  } finally {
    if (rowB) await fixture.cleanup(clientB, storeB.id);
    if (rowA) await fixture.cleanup(clientA, storeA.id);
  }
}
