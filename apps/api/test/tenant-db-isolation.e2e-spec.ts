import { createHash, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type {
  StoreApiKeyCreateInput,
  StoreApiKeyUncheckedCreateInput,
  StoreDomainCreateInput,
  StoreDomainUncheckedCreateInput,
  StoreSettingsCreateInput,
  StoreSettingsUncheckedCreateInput,
} from '../src/infra/database/db-types.js';
import { getStoreOwnedModels } from '../src/infra/database/model-registry.js';
import type { TenantDbClient } from '../src/infra/database/tenant-db.service.js';
import type { StoreModelName } from '../src/infra/database/scoped-client.js';
import { TenantDbService } from '../src/infra/database/tenant-db.service.js';
import { PrismaService } from '../src/infra/database/prisma.service.js';
import { closeTestApp, createTestApp } from './support/create-test-app.js';

interface TestStore {
  id: string;
  slug: string;
}

interface RowRequest {
  id?: string;
  storeId: string;
  otherStoreId?: string;
  marker: string;
  useStoreFilter?: boolean;
}

interface StoreOwnedFixture {
  create(
    client: TenantDbClient,
    storeId: string,
    marker: string,
  ): Promise<{ id: string; expectedMarker: string }>;
  run(client: TenantDbClient, operation: string, request: RowRequest): Promise<unknown>;
  marker(client: TenantDbClient, id: string): Promise<string | null>;
  cleanup(client: TenantDbClient, storeId: string): Promise<void>;
}

function keyHash(marker: string): string {
  return createHash('sha256').update(marker).digest('hex');
}

const fixtures: Partial<Record<StoreModelName, StoreOwnedFixture>> = {
  StoreSettings: {
    create: async (client, storeId, marker) => {
      const row = await client.storeSettings.create({
        data: {
          storeId,
          contactEmail: `${marker}@example.test`,
        } satisfies StoreSettingsUncheckedCreateInput,
        select: { id: true },
      });
      return { id: row.id, expectedMarker: `${marker}@example.test` };
    },
    run: async (client, operation, requestData) => {
      const where = requestData.id
        ? { id: requestData.id }
        : requestData.useStoreFilter === false
          ? {}
          : { storeId: requestData.storeId };
      switch (operation) {
        case 'findMany':
          return client.storeSettings.findMany({ where, select: { id: true, storeId: true } });
        case 'findFirst':
          return client.storeSettings.findFirst({ where, select: { id: true, storeId: true } });
        case 'findUnique':
          return client.storeSettings.findUnique({
            where: { id: requestData.id ?? '' },
            select: { id: true, storeId: true, contactEmail: true },
          });
        case 'count':
          return client.storeSettings.count({ where });
        case 'aggregate':
          return client.storeSettings.aggregate({ where, _count: { _all: true } });
        case 'groupBy':
          return client.storeSettings.groupBy({ where, by: ['storeId'] });
        case 'update':
          return client.storeSettings.update({
            where: { id: requestData.id ?? '' },
            data: { contactEmail: `${requestData.marker}@example.test` },
          });
        case 'updateMany':
          return client.storeSettings.updateMany({
            where,
            data: { contactEmail: `${requestData.marker}@example.test` },
          });
        case 'delete':
          return client.storeSettings.delete({ where: { id: requestData.id ?? '' } });
        case 'deleteMany':
          return client.storeSettings.deleteMany({ where });
        case 'upsert':
          return client.storeSettings.upsert({
            where: { id: requestData.id ?? '' },
            create: {
              storeId: requestData.otherStoreId ?? '',
              contactEmail: `${requestData.marker}@example.test`,
            },
            update: { contactEmail: `${requestData.marker}@example.test` },
            select: { id: true, storeId: true, contactEmail: true },
          });
        case 'createMismatch':
          return client.storeSettings.create({
            data: {
              storeId: requestData.otherStoreId ?? '',
              contactEmail: `${requestData.marker}@example.test`,
            },
          });
        case 'createManyMixed':
          return client.storeSettings.createMany({
            data: [
              {
                storeId: requestData.storeId,
                contactEmail: `${requestData.marker}-a@example.test`,
              },
              {
                storeId: requestData.otherStoreId ?? '',
                contactEmail: `${requestData.marker}-b@example.test`,
              },
            ],
          });
        case 'move':
          return client.storeSettings.update({
            where: { id: requestData.id ?? '' },
            data: { storeId: requestData.otherStoreId ?? '' },
          });
        case 'relation':
          return client.storeSettings.create({
            data: {
              store: { connect: { id: requestData.storeId } },
              contactEmail: `${requestData.marker}@example.test`,
            },
          });
        case 'nested': {
          const data = {
            storeId: requestData.storeId,
            contactEmail: `${requestData.marker}@example.test`,
            nested: { connect: { id: requestData.id ?? '' } },
          } as unknown as StoreSettingsCreateInput;
          return client.storeSettings.create({ data });
        }
        default:
          throw new Error(`Unknown StoreSettings test operation: ${operation}`);
      }
    },
    cleanup: async (client, storeId) => {
      await client.storeSettings.deleteMany({ where: { storeId } });
    },
    marker: async (client, id) =>
      (await client.storeSettings.findUnique({ where: { id }, select: { contactEmail: true } }))
        ?.contactEmail ?? null,
  },
  StoreDomain: {
    create: async (client, storeId, marker) => {
      const row = await client.storeDomain.create({
        data: { storeId, host: `${marker}.localhost` } satisfies StoreDomainUncheckedCreateInput,
        select: { id: true },
      });
      return { id: row.id, expectedMarker: `${marker}.localhost` };
    },
    run: async (client, operation, requestData) => {
      const where = requestData.id
        ? { id: requestData.id }
        : requestData.useStoreFilter === false
          ? {}
          : { storeId: requestData.storeId };
      switch (operation) {
        case 'findMany':
          return client.storeDomain.findMany({ where, select: { id: true, storeId: true } });
        case 'findFirst':
          return client.storeDomain.findFirst({ where, select: { id: true, storeId: true } });
        case 'findUnique':
          return client.storeDomain.findUnique({
            where: { id: requestData.id ?? '' },
            select: { id: true, storeId: true, host: true },
          });
        case 'count':
          return client.storeDomain.count({ where });
        case 'aggregate':
          return client.storeDomain.aggregate({ where, _count: { _all: true } });
        case 'groupBy':
          return client.storeDomain.groupBy({ where, by: ['storeId'] });
        case 'update':
          return client.storeDomain.update({
            where: { id: requestData.id ?? '' },
            data: { host: `${requestData.marker}.localhost` },
          });
        case 'updateMany':
          return client.storeDomain.updateMany({
            where,
            data: { host: `${requestData.marker}.localhost` },
          });
        case 'delete':
          return client.storeDomain.delete({ where: { id: requestData.id ?? '' } });
        case 'deleteMany':
          return client.storeDomain.deleteMany({ where });
        case 'upsert':
          return client.storeDomain.upsert({
            where: { id: requestData.id ?? '' },
            create: {
              storeId: requestData.otherStoreId ?? '',
              host: `${requestData.marker}.localhost`,
            },
            update: { host: `${requestData.marker}.localhost` },
            select: { id: true, storeId: true, host: true },
          });
        case 'createMismatch':
          return client.storeDomain.create({
            data: {
              storeId: requestData.otherStoreId ?? '',
              host: `${requestData.marker}.localhost`,
            },
          });
        case 'createManyMixed':
          return client.storeDomain.createMany({
            data: [
              { storeId: requestData.storeId, host: `${requestData.marker}-a.localhost` },
              {
                storeId: requestData.otherStoreId ?? '',
                host: `${requestData.marker}-b.localhost`,
              },
            ],
          });
        case 'move':
          return client.storeDomain.update({
            where: { id: requestData.id ?? '' },
            data: { storeId: requestData.otherStoreId ?? '' },
          });
        case 'relation':
          return client.storeDomain.create({
            data: {
              store: { connect: { id: requestData.storeId } },
              host: `${requestData.marker}.localhost`,
            },
          });
        case 'nested': {
          const data = {
            storeId: requestData.storeId,
            host: `${requestData.marker}.localhost`,
            nested: { connect: { id: requestData.id ?? '' } },
          } as unknown as StoreDomainCreateInput;
          return client.storeDomain.create({ data });
        }
        default:
          throw new Error(`Unknown StoreDomain test operation: ${operation}`);
      }
    },
    cleanup: async (client, storeId) => {
      await client.storeDomain.deleteMany({ where: { storeId } });
    },
    marker: async (client, id) =>
      (await client.storeDomain.findUnique({ where: { id }, select: { host: true } }))?.host ??
      null,
  },
  StoreApiKey: {
    create: async (client, storeId, marker) => {
      const row = await client.storeApiKey.create({
        data: {
          storeId,
          name: marker,
          keyPrefix: marker.slice(0, 8),
          keyHash: keyHash(marker),
        } satisfies StoreApiKeyUncheckedCreateInput,
        select: { id: true },
      });
      return { id: row.id, expectedMarker: marker };
    },
    run: async (client, operation, requestData) => {
      const where = requestData.id
        ? { id: requestData.id }
        : requestData.useStoreFilter === false
          ? {}
          : { storeId: requestData.storeId };
      const createData = {
        name: requestData.marker,
        keyPrefix: requestData.marker.slice(0, 8),
        keyHash: keyHash(requestData.marker),
      };
      switch (operation) {
        case 'findMany':
          return client.storeApiKey.findMany({ where, select: { id: true, storeId: true } });
        case 'findFirst':
          return client.storeApiKey.findFirst({ where, select: { id: true, storeId: true } });
        case 'findUnique':
          return client.storeApiKey.findUnique({
            where: { id: requestData.id ?? '' },
            select: { id: true, storeId: true, name: true },
          });
        case 'count':
          return client.storeApiKey.count({ where });
        case 'aggregate':
          return client.storeApiKey.aggregate({ where, _count: { _all: true } });
        case 'groupBy':
          return client.storeApiKey.groupBy({ where, by: ['storeId'] });
        case 'update':
          return client.storeApiKey.update({
            where: { id: requestData.id ?? '' },
            data: { name: requestData.marker },
          });
        case 'updateMany':
          return client.storeApiKey.updateMany({ where, data: { name: requestData.marker } });
        case 'delete':
          return client.storeApiKey.delete({ where: { id: requestData.id ?? '' } });
        case 'deleteMany':
          return client.storeApiKey.deleteMany({ where });
        case 'upsert':
          return client.storeApiKey.upsert({
            where: { id: requestData.id ?? '' },
            create: { ...createData, storeId: requestData.otherStoreId ?? '' },
            update: { name: requestData.marker },
            select: { id: true, storeId: true, name: true },
          });
        case 'createMismatch':
          return client.storeApiKey.create({
            data: {
              ...createData,
              storeId: requestData.otherStoreId ?? '',
            },
          });
        case 'createManyMixed':
          return client.storeApiKey.createMany({
            data: [
              { ...createData, storeId: requestData.storeId },
              {
                ...createData,
                storeId: requestData.otherStoreId ?? '',
                name: `${requestData.marker}-other`,
                keyHash: keyHash(`${requestData.marker}-other`),
              },
            ],
          });
        case 'move':
          return client.storeApiKey.update({
            where: { id: requestData.id ?? '' },
            data: { storeId: requestData.otherStoreId ?? '' },
          });
        case 'relation':
          return client.storeApiKey.create({
            data: {
              ...createData,
              store: { connect: { id: requestData.storeId } },
            },
          });
        case 'nested': {
          const data = {
            ...createData,
            storeId: requestData.storeId,
            nested: { connect: { id: requestData.id ?? '' } },
          } as unknown as StoreApiKeyCreateInput;
          return client.storeApiKey.create({ data });
        }
        default:
          throw new Error(`Unknown StoreApiKey test operation: ${operation}`);
      }
    },
    cleanup: async (client, storeId) => {
      await client.storeApiKey.deleteMany({ where: { storeId } });
    },
    marker: async (client, id) =>
      (await client.storeApiKey.findUnique({ where: { id }, select: { name: true } }))?.name ??
      null,
  },
} satisfies Record<string, StoreOwnedFixture>;

async function createStore(prisma: PrismaService): Promise<TestStore> {
  const slug = `t-${randomBytes(6).toString('hex')}`;
  const store = await prisma.store.create({
    data: { slug, name: `Isolation ${slug}` },
    select: { id: true },
  });
  return { id: store.id, slug };
}

async function cleanupStores(
  prisma: PrismaService,
  tenantDb: TenantDbService,
  storeIds: readonly string[],
): Promise<void> {
  if (storeIds.length === 0) return;
  for (const fixture of Object.values(fixtures)) {
    for (const storeId of storeIds) await fixture.cleanup(tenantDb.forStore(storeId), storeId);
  }
  await prisma.$transaction([
    prisma.storeApiKey.deleteMany({ where: { storeId: { in: [...storeIds] } } }),
    prisma.storeSettings.deleteMany({ where: { storeId: { in: [...storeIds] } } }),
    prisma.storeDomain.deleteMany({ where: { storeId: { in: [...storeIds] } } }),
    prisma.store.deleteMany({ where: { id: { in: [...storeIds] } } }),
  ]);
}

describe('tenant-scoped database isolation', () => {
  let app: NestExpressApplication | undefined;
  let prisma: PrismaService;
  let tenantDb: TenantDbService;

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    tenantDb = app.get(TenantDbService);
  });

  afterAll(async () => closeTestApp(app));

  it('has a fixture factory for every generated store-owned model', () => {
    for (const model of getStoreOwnedModels()) {
      expect(
        Object.hasOwn(fixtures, model),
        `Add an isolation fixture for model ${model} before shipping it`,
      ).toBe(true);
    }
  });

  it('keeps reads and writes isolated for every store-owned model', async () => {
    const stores: TestStore[] = [];
    try {
      stores.push(await createStore(prisma));
      stores.push(await createStore(prisma));
      const [storeA, storeB] = stores;
      if (!storeA || !storeB) throw new Error('Expected two isolated stores.');
      const clientA = tenantDb.forStore(storeA.id);
      const clientB = tenantDb.forStore(storeB.id);

      for (const model of getStoreOwnedModels()) {
        const fixture = fixtures[model];
        if (!fixture)
          throw new Error(`Add an isolation fixture for model ${model} before shipping it`);
        const markerA = `${model}-${storeA.slug}`;
        const markerB = `${model}-${storeB.slug}`;
        const rowA = await fixture.create(clientA, storeA.id, markerA);
        const rowB = await fixture.create(clientB, storeB.id, markerB);
        const foreignRequest = {
          id: rowA.id,
          storeId: storeA.id,
          otherStoreId: storeB.id,
          marker: markerB,
        };

        expect(await fixture.run(clientB, 'findMany', foreignRequest)).toEqual([]);
        expect(await fixture.run(clientB, 'findFirst', foreignRequest)).toBeNull();
        expect(await fixture.run(clientB, 'findUnique', foreignRequest)).toBeNull();
        expect(await fixture.run(clientB, 'count', foreignRequest)).toBe(0);
        expect(await fixture.run(clientB, 'aggregate', foreignRequest)).toMatchObject({
          _count: { _all: 0 },
        });
        expect(await fixture.run(clientB, 'groupBy', foreignRequest)).toEqual([]);

        await expect(fixture.run(clientB, 'update', foreignRequest)).rejects.toThrow();
        expect(await fixture.run(clientB, 'updateMany', foreignRequest)).toMatchObject({
          count: 0,
        });
        await expect(fixture.run(clientB, 'delete', foreignRequest)).rejects.toThrow();
        expect(await fixture.run(clientB, 'deleteMany', foreignRequest)).toMatchObject({
          count: 0,
        });
        if (model === 'StoreSettings') {
          await expect(fixture.run(clientB, 'upsert', foreignRequest)).rejects.toThrow();
        } else {
          const upsertedB = await fixture.run(clientB, 'upsert', foreignRequest);
          expect(upsertedB).not.toBeNull();
        }

        const ownRows = await fixture.run(clientA, 'findMany', {
          storeId: storeA.id,
          marker: markerA,
          useStoreFilter: false,
        });
        expect(ownRows).toHaveLength(1);
        expect(
          await fixture.run(clientA, 'count', {
            storeId: storeA.id,
            marker: markerA,
            useStoreFilter: false,
          }),
        ).toBe(1);
        expect(await fixture.run(clientA, 'findUnique', foreignRequest)).not.toBeNull();
        expect(await fixture.marker(clientA, rowA.id)).toBe(rowA.expectedMarker);

        await expect(fixture.run(clientA, 'createMismatch', foreignRequest)).rejects.toThrow(
          'create data storeId must match the current tenant',
        );
        await expect(fixture.run(clientA, 'createManyMixed', foreignRequest)).rejects.toThrow(
          'create data storeId must match the current tenant',
        );
        await expect(fixture.run(clientA, 'move', foreignRequest)).rejects.toThrow(
          'cannot change storeId or the store relation',
        );
        await expect(fixture.run(clientA, 'relation', foreignRequest)).rejects.toThrow(
          'the store relation form is not allowed',
        );
        await expect(fixture.run(clientA, 'nested', foreignRequest)).rejects.toThrow(
          'Nested writes are not allowed on tenant-scoped models',
        );
        expect(await fixture.run(clientA, 'findUnique', foreignRequest)).not.toBeNull();

        // Read each fixture back from its own tenant after all cross-tenant attempts.
        expect(
          await fixture.run(clientB, 'findUnique', { ...foreignRequest, id: rowB.id }),
        ).not.toBeNull();
      }
    } finally {
      await cleanupStores(
        prisma,
        tenantDb,
        stores.map((store) => store.id),
      );
    }
  });
});
