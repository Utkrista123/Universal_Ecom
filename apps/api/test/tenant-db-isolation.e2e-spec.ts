import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type {
  StoreApiKeyCreateInput,
  StoreApiKeyUncheckedCreateInput,
  CustomerSessionUncheckedCreateInput,
  CustomerUncheckedCreateInput,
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

function uniqueHost(): string {
  return `t-${randomBytes(6).toString('hex')}.localhost`;
}

function apiKeyData(marker: string) {
  const hash = keyHash(marker);
  return { name: marker, keyPrefix: hash.slice(0, 8), keyHash: hash };
}

const fixtures: Partial<Record<StoreModelName, StoreOwnedFixture>> = {
  CustomerSession: {
    create: async (client, storeId, marker) => {
      const customer = await client.customer.create({
        data: {
          storeId,
          email: `${createHash('sha256').update(marker).digest('hex').slice(0, 12)}@example.test`,
          passwordHash: 'test-only-unusable-hash',
          name: marker,
        } satisfies CustomerUncheckedCreateInput,
        select: { id: true },
      });
      const tokenHash = createHash('sha256').update(marker).digest('hex');
      const row = await client.customerSession.create({
        data: {
          storeId,
          customerId: customer.id,
          familyId: randomUUID(),
          tokenHash,
          expiresAt: new Date(Date.now() + 60_000),
        } satisfies CustomerSessionUncheckedCreateInput,
        select: { id: true },
      });
      return { id: row.id, expectedMarker: tokenHash };
    },
    run: async (client, operation, requestData) => {
      const where = requestData.id ? { id: requestData.id } : { storeId: requestData.storeId };
      const tokenHash = createHash('sha256').update(requestData.marker).digest('hex');
      switch (operation) {
        case 'findMany':
          return client.customerSession.findMany({ where, select: { id: true, storeId: true } });
        case 'findFirst':
          return client.customerSession.findFirst({ where, select: { id: true, storeId: true } });
        case 'findUnique':
          return client.customerSession.findUnique({
            where: { id: requestData.id ?? '' },
            select: { id: true, storeId: true, tokenHash: true },
          });
        case 'count':
          return client.customerSession.count({ where });
        case 'aggregate':
          return client.customerSession.aggregate({ where, _count: { _all: true } });
        case 'groupBy':
          return client.customerSession.groupBy({ where, by: ['storeId'] });
        case 'update':
          return client.customerSession.update({
            where: { id: requestData.id ?? '' },
            data: { usedAt: new Date() },
          });
        case 'updateMany':
          return client.customerSession.updateMany({ where, data: { usedAt: new Date() } });
        case 'delete':
          return client.customerSession.delete({ where: { id: requestData.id ?? '' } });
        case 'deleteMany':
          return client.customerSession.deleteMany({ where });
        case 'upsert': {
          const customer = await client.customer.findFirst({
            where: { storeId: requestData.otherStoreId ?? '' },
            select: { id: true },
          });
          if (!customer) throw new Error('Expected a same-store customer for the upsert fixture.');
          return client.customerSession.upsert({
            where: { id: requestData.id ?? '' },
            create: {
              storeId: requestData.otherStoreId ?? '',
              customerId: customer.id,
              familyId: randomUUID(),
              tokenHash,
              expiresAt: new Date(Date.now() + 60_000),
            } satisfies CustomerSessionUncheckedCreateInput,
            update: { usedAt: new Date() },
          });
        }
        case 'createMismatch':
          return client.customerSession.create({
            data: {
              storeId: requestData.otherStoreId ?? '',
              customerId: requestData.id ?? '',
              familyId: randomUUID(),
              tokenHash,
              expiresAt: new Date(Date.now() + 60_000),
            } satisfies CustomerSessionUncheckedCreateInput,
          });
        case 'createManyMixed':
          return client.customerSession.createMany({
            data: [
              {
                storeId: requestData.storeId,
                customerId: requestData.id ?? '',
                familyId: randomUUID(),
                tokenHash,
                expiresAt: new Date(Date.now() + 60_000),
              },
              {
                storeId: requestData.otherStoreId ?? '',
                customerId: requestData.id ?? '',
                familyId: randomUUID(),
                tokenHash: `${tokenHash.slice(0, 63)}a`,
                expiresAt: new Date(Date.now() + 60_000),
              },
            ],
          });
        case 'move':
          return client.customerSession.update({
            where: { id: requestData.id ?? '' },
            data: { storeId: requestData.otherStoreId ?? '' },
          });
        case 'relation':
          return client.customerSession.create({
            data: {
              store: { connect: { id: requestData.storeId } },
              customer: {
                connect: { storeId_id: { storeId: requestData.storeId, id: requestData.id ?? '' } },
              },
              familyId: randomUUID(),
              tokenHash,
              expiresAt: new Date(Date.now() + 60_000),
            },
          });
        case 'nested':
          return client.customerSession.create({
            data: {
              storeId: requestData.storeId,
              customerId: requestData.id ?? '',
              familyId: randomUUID(),
              tokenHash,
              expiresAt: new Date(Date.now() + 60_000),
              nested: { connect: { id: requestData.id ?? '' } },
            } as never,
          });
        default:
          throw new Error(`Unknown CustomerSession test operation: ${operation}`);
      }
    },
    cleanup: async (client, storeId) => {
      await client.customerSession.deleteMany({ where: { storeId } });
      await client.customer.deleteMany({ where: { storeId } });
    },
    marker: async (client, id) =>
      (await client.customerSession.findUnique({ where: { id }, select: { tokenHash: true } }))
        ?.tokenHash ?? null,
  },
  Customer: {
    create: async (client, storeId, marker) => {
      const row = await client.customer.create({
        data: {
          storeId,
          email: `${createHash('sha256').update(marker).digest('hex').slice(0, 12)}@example.test`,
          passwordHash: 'test-only-unusable-hash',
          name: marker,
        } satisfies CustomerUncheckedCreateInput,
        select: { id: true },
      });
      return { id: row.id, expectedMarker: marker };
    },
    run: async (client, operation, requestData) => {
      const where = requestData.id ? { id: requestData.id } : { storeId: requestData.storeId };
      const email = `${createHash('sha256').update(requestData.marker).digest('hex').slice(0, 12)}@example.test`;
      switch (operation) {
        case 'findMany':
          return client.customer.findMany({ where, select: { id: true, storeId: true } });
        case 'findFirst':
          return client.customer.findFirst({ where, select: { id: true, storeId: true } });
        case 'findUnique':
          return client.customer.findUnique({
            where: { id: requestData.id ?? '' },
            select: { id: true, storeId: true, name: true },
          });
        case 'count':
          return client.customer.count({ where });
        case 'aggregate':
          return client.customer.aggregate({ where, _count: { _all: true } });
        case 'groupBy':
          return client.customer.groupBy({ where, by: ['storeId'] });
        case 'update':
          return client.customer.update({
            where: { id: requestData.id ?? '' },
            data: { name: requestData.marker },
          });
        case 'updateMany':
          return client.customer.updateMany({ where, data: { name: requestData.marker } });
        case 'delete':
          return client.customer.delete({ where: { id: requestData.id ?? '' } });
        case 'deleteMany':
          return client.customer.deleteMany({ where });
        case 'upsert':
          return client.customer.upsert({
            where: { id: requestData.id ?? '' },
            create: {
              storeId: requestData.otherStoreId ?? '',
              email,
              passwordHash: 'test-only-unusable-hash',
              name: requestData.marker,
            },
            update: { name: requestData.marker },
          });
        case 'createMismatch':
          return client.customer.create({
            data: {
              storeId: requestData.otherStoreId ?? '',
              email,
              passwordHash: 'test-only-unusable-hash',
              name: requestData.marker,
            },
          });
        case 'createManyMixed':
          return client.customer.createMany({
            data: [
              {
                storeId: requestData.storeId,
                email,
                passwordHash: 'test-only-unusable-hash',
                name: requestData.marker,
              },
              {
                storeId: requestData.otherStoreId ?? '',
                email: `${email.slice(0, -12)}other@example.test`,
                passwordHash: 'test-only-unusable-hash',
                name: requestData.marker,
              },
            ],
          });
        case 'move':
          return client.customer.update({
            where: { id: requestData.id ?? '' },
            data: { storeId: requestData.otherStoreId ?? '' },
          });
        case 'relation':
          return client.customer.create({
            data: {
              store: { connect: { id: requestData.storeId } },
              email,
              passwordHash: 'test-only-unusable-hash',
              name: requestData.marker,
            },
          });
        case 'nested':
          return client.customer.create({
            data: {
              storeId: requestData.storeId,
              email,
              passwordHash: 'test-only-unusable-hash',
              name: requestData.marker,
              sessions: { create: [] },
            },
          });
        default:
          throw new Error(`Unknown Customer test operation: ${operation}`);
      }
    },
    cleanup: async (client, storeId) => {
      await client.customerSession.deleteMany({ where: { storeId } });
      await client.customer.deleteMany({ where: { storeId } });
    },
    marker: async (client, id) =>
      (await client.customer.findUnique({ where: { id }, select: { name: true } }))?.name ?? null,
  },
  StoreSettings: {
    create: async (client, storeId, marker) => {
      const row = await client.storeSettings.create({
        data: {
          storeId,
          contactEmail: `${marker.toLowerCase()}@example.test`,
        } satisfies StoreSettingsUncheckedCreateInput,
        select: { id: true },
      });
      return { id: row.id, expectedMarker: `${marker.toLowerCase()}@example.test` };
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
            data: { contactEmail: `${requestData.marker.toLowerCase()}@example.test` },
          });
        case 'updateMany':
          return client.storeSettings.updateMany({
            where,
            data: { contactEmail: `${requestData.marker.toLowerCase()}@example.test` },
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
              contactEmail: `${requestData.marker.toLowerCase()}@example.test`,
            },
            update: { contactEmail: `${requestData.marker.toLowerCase()}@example.test` },
            select: { id: true, storeId: true, contactEmail: true },
          });
        case 'createMismatch':
          return client.storeSettings.create({
            data: {
              storeId: requestData.otherStoreId ?? '',
              contactEmail: `${requestData.marker.toLowerCase()}@example.test`,
            },
          });
        case 'createManyMixed':
          return client.storeSettings.createMany({
            data: [
              {
                storeId: requestData.storeId,
                contactEmail: `${requestData.marker.toLowerCase()}-a@example.test`,
              },
              {
                storeId: requestData.otherStoreId ?? '',
                contactEmail: `${requestData.marker.toLowerCase()}-b@example.test`,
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
              contactEmail: `${requestData.marker.toLowerCase()}@example.test`,
            },
          });
        case 'nested': {
          const data = {
            storeId: requestData.storeId,
            contactEmail: `${requestData.marker.toLowerCase()}@example.test`,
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
    create: async (client, storeId, _marker) => {
      const host = uniqueHost();
      const row = await client.storeDomain.create({
        data: { storeId, host, isPrimary: false } satisfies StoreDomainUncheckedCreateInput,
        select: { id: true },
      });
      return { id: row.id, expectedMarker: host };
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
            data: { host: uniqueHost() },
          });
        case 'updateMany':
          return client.storeDomain.updateMany({
            where,
            data: { host: uniqueHost() },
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
              host: uniqueHost(),
            },
            update: { host: uniqueHost() },
            select: { id: true, storeId: true, host: true },
          });
        case 'createMismatch':
          return client.storeDomain.create({
            data: {
              storeId: requestData.otherStoreId ?? '',
              host: uniqueHost(),
            },
          });
        case 'createManyMixed':
          return client.storeDomain.createMany({
            data: [
              { storeId: requestData.storeId, host: uniqueHost() },
              {
                storeId: requestData.otherStoreId ?? '',
                host: uniqueHost(),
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
              host: uniqueHost(),
            },
          });
        case 'nested': {
          const data = {
            storeId: requestData.storeId,
            host: uniqueHost(),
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
          ...apiKeyData(marker),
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
            create: {
              ...apiKeyData(`${requestData.marker}-upsert`),
              storeId: requestData.otherStoreId ?? '',
            },
            update: { name: requestData.marker },
            select: { id: true, storeId: true, name: true },
          });
        case 'createMismatch':
          return client.storeApiKey.create({
            data: {
              ...apiKeyData(`${requestData.marker}-mismatch`),
              storeId: requestData.otherStoreId ?? '',
            },
          });
        case 'createManyMixed':
          return client.storeApiKey.createMany({
            data: [
              {
                ...apiKeyData(`${requestData.marker}-mixed-a`),
                storeId: requestData.storeId,
              },
              {
                ...apiKeyData(`${requestData.marker}-mixed-b`),
                storeId: requestData.otherStoreId ?? '',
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
              ...apiKeyData(`${requestData.marker}-relation`),
              store: { connect: { id: requestData.storeId } },
            },
          });
        case 'nested': {
          const data = {
            ...apiKeyData(`${requestData.marker}-nested`),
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

async function createStore(prisma: PrismaService, stores: TestStore[]): Promise<void> {
  const slug = `t-${randomBytes(6).toString('hex')}`;
  const store = await prisma.store.create({
    data: { slug, name: `Isolation ${slug}`, currency: 'NPR' },
    select: { id: true },
  });
  stores.push({ id: store.id, slug });
  await prisma.storeDomain.create({
    data: { storeId: store.id, host: `i-${slug}.localhost`, isPrimary: true },
  });
}

async function cleanupStores(
  prisma: PrismaService,
  tenantDb: TenantDbService,
  storeIds: readonly string[],
): Promise<void> {
  if (storeIds.length === 0) return;
  try {
    for (const fixture of Object.values(fixtures)) {
      for (const storeId of storeIds) await fixture.cleanup(tenantDb.forStore(storeId), storeId);
    }
  } finally {
    await prisma.$transaction([
      prisma.customerSession.deleteMany({ where: { storeId: { in: [...storeIds] } } }),
      prisma.customer.deleteMany({ where: { storeId: { in: [...storeIds] } } }),
      prisma.storeApiKey.deleteMany({ where: { storeId: { in: [...storeIds] } } }),
      prisma.storeSettings.deleteMany({ where: { storeId: { in: [...storeIds] } } }),
      prisma.storeDomain.deleteMany({ where: { storeId: { in: [...storeIds] } } }),
      prisma.store.deleteMany({ where: { id: { in: [...storeIds] } } }),
    ]);
  }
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

  it.each(getStoreOwnedModels())('keeps reads and writes isolated for %s', async (model) => {
    const stores: TestStore[] = [];
    try {
      await createStore(prisma, stores);
      await createStore(prisma, stores);
      const [storeA, storeB] = stores;
      if (!storeA || !storeB) throw new Error('Expected two isolated stores.');
      const clientA = tenantDb.forStore(storeA.id);
      const clientB = tenantDb.forStore(storeB.id);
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
      expect(await fixture.run(clientB, 'updateMany', foreignRequest)).toMatchObject({ count: 0 });
      await expect(fixture.run(clientB, 'delete', foreignRequest)).rejects.toThrow();
      expect(await fixture.run(clientB, 'deleteMany', foreignRequest)).toMatchObject({ count: 0 });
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
    } finally {
      await cleanupStores(
        prisma,
        tenantDb,
        stores.map((store) => store.id),
      );
    }
  });
});
