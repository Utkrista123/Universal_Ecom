import { createHash, randomBytes } from 'node:crypto';
import type {
  StoreApiKeyCreateInput,
  StoreApiKeyUncheckedCreateInput,
  StoreDomainCreateInput,
  StoreDomainUncheckedCreateInput,
  StoreSettingsCreateInput,
} from '../../src/infra/database/db-types.js';
import type { TenantDbClient } from '../../src/infra/database/tenant-db.service.js';
import type { StoreModelName } from '../../src/infra/database/scoped-client.js';
export interface TestStore {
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

export interface StoreOwnedFixture {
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

export const fixtures: Partial<Record<StoreModelName, StoreOwnedFixture>> = {
  StoreSettings: {
    create: async (client, storeId, marker) => {
      const row = await client.storeSettings.update({
        where: { storeId },
        data: { contactEmail: `${marker.toLowerCase()}@example.test` },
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
