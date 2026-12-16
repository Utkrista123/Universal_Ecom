import type { PrismaClient } from '../../generated/prisma/client.js';
import { isStoreOwnedModel, type StoreOwnedModelName } from './model-registry.js';

const nestedWriteKeys = new Set([
  'create',
  'createMany',
  'connect',
  'connectOrCreate',
  'update',
  'updateMany',
  'upsert',
  'delete',
  'deleteMany',
  'set',
  'disconnect',
]);

const uniqueWhereOperations = new Set(['findUnique', 'findUniqueOrThrow', 'update', 'delete']);
const filteredWhereOperations = new Set([
  'findMany',
  'findFirst',
  'findFirstOrThrow',
  'count',
  'aggregate',
  'groupBy',
  'updateMany',
  'updateManyAndReturn',
  'deleteMany',
]);
const createOperations = new Set(['create', 'createMany', 'createManyAndReturn']);

type PlainRecord = Record<string, unknown>;

function isPlainRecord(value: unknown): value is PlainRecord {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value) as object | null;
  return prototype === Object.prototype || prototype === null;
}

function requireRecord(value: unknown, label: string): PlainRecord {
  if (!isPlainRecord(value)) throw new Error(`Tenant-scoped ${label} must be an object.`);
  return value;
}

function assertNoNestedWrites(value: unknown): void {
  if (Array.isArray(value)) {
    for (const entry of value) assertNoNestedWrites(entry);
    return;
  }
  if (!isPlainRecord(value)) return;

  // This intentionally also rejects JSON fields that contain a nested-write key.
  for (const [key, nestedValue] of Object.entries(value)) {
    if (nestedWriteKeys.has(key)) {
      throw new Error(
        'Nested writes are not allowed on tenant-scoped models. Write each model separately.',
      );
    }
    assertNoNestedWrites(nestedValue);
  }
}

function assertStoreIdMatches(value: unknown, storeId: string, location: string): void {
  if (value !== undefined && value !== storeId) {
    throw new Error(`The ${location} storeId must match the current tenant.`);
  }
}

function withScopedWhere(where: unknown, storeId: string, unique: boolean): PlainRecord {
  if (where === undefined) return { storeId };
  const currentWhere = requireRecord(where, 'where clause');
  assertStoreIdMatches(currentWhere.storeId, storeId, 'where clause');

  if (unique) return { ...currentWhere, storeId };
  return { AND: [currentWhere, { storeId }] };
}

function withCreateStoreId(data: unknown, storeId: string): PlainRecord {
  const currentData = requireRecord(data, 'create data');
  if ('store' in currentData) {
    throw new Error('Use storeId in create data; the store relation form is not allowed.');
  }
  assertStoreIdMatches(currentData.storeId, storeId, 'create data');
  assertNoNestedWrites(currentData);
  return { ...currentData, storeId };
}

function withCreateData(data: unknown, storeId: string): PlainRecord | PlainRecord[] {
  if (Array.isArray(data)) return data.map((entry) => withCreateStoreId(entry, storeId));
  return withCreateStoreId(data, storeId);
}

function assertUpdateData(data: unknown): void {
  const currentData = requireRecord(data, 'update data');
  if ('storeId' in currentData || 'store' in currentData) {
    throw new Error('Tenant-scoped updates cannot change storeId or the store relation.');
  }
  assertNoNestedWrites(currentData);
}

export function scopeOperationArguments(
  model: string,
  operation: string,
  args: unknown,
  storeId: string,
): unknown {
  if (!isStoreOwnedModel(model)) {
    throw new Error(
      `Model ${model} is not a store-owned model available through the scoped client.`,
    );
  }

  const scopedArgs = { ...requireRecord(args, 'query arguments') };

  if (uniqueWhereOperations.has(operation)) {
    scopedArgs.where = withScopedWhere(scopedArgs.where, storeId, true);
    if (operation === 'update') assertUpdateData(scopedArgs.data);
    return scopedArgs;
  }

  if (filteredWhereOperations.has(operation)) {
    scopedArgs.where = withScopedWhere(scopedArgs.where, storeId, false);
    if (operation === 'updateMany' || operation === 'updateManyAndReturn') {
      assertUpdateData(scopedArgs.data);
    }
    return scopedArgs;
  }

  if (createOperations.has(operation)) {
    scopedArgs.data = withCreateData(scopedArgs.data, storeId);
    return scopedArgs;
  }

  if (operation === 'upsert') {
    scopedArgs.where = withScopedWhere(scopedArgs.where, storeId, true);
    scopedArgs.create = withCreateStoreId(scopedArgs.create, storeId);
    assertUpdateData(scopedArgs.update);
    return scopedArgs;
  }

  throw new Error(`Prisma operation ${operation} is not allowed through the tenant-scoped client.`);
}

export async function runScopedQuery<TArgs, TResult>(
  model: string,
  operation: string,
  args: TArgs,
  query: (scopedArgs: TArgs) => Promise<TResult>,
  resolveStoreId: () => string,
): Promise<TResult> {
  const storeId = resolveStoreId();
  const scopedArgs = scopeOperationArguments(model, operation, args, storeId);
  return query(scopedArgs as TArgs);
}

export function createScopedClient(base: PrismaClient, resolveStoreId: () => string) {
  return base.$extends({
    name: 'tenant-store-scope',
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          return runScopedQuery(model, operation, args, query, resolveStoreId);
        },
      },
    },
  });
}

export type ScopedPrismaClient = ReturnType<typeof createScopedClient>;
export type StoreModelName = StoreOwnedModelName;
