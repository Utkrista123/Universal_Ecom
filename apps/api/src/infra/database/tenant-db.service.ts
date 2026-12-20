import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { TenantContextService } from '../../common/tenancy/tenant-context.js';
import { GLOBAL_MODELS, getStoreOwnedModels, isGlobalModel } from './model-registry.js';
import {
  createScopedClient,
  type ScopedPrismaClient,
  type StoreModelName,
} from './scoped-client.js';
import { PrismaService } from './prisma.service.js';

const storeDelegateNames = getStoreOwnedModels().map(
  (modelName) => modelName.charAt(0).toLowerCase() + modelName.slice(1),
);
const storeDelegateNameSet = new Set(storeDelegateNames);
const blockedRawMethods = new Set([
  '$queryRaw',
  '$queryRawTyped',
  '$queryRawUnsafe',
  '$executeRaw',
  '$executeRawUnsafe',
  '$runCommandRaw',
]);
const blockedLifecycleMethods = new Set(['$connect', '$disconnect', '$on', '$extends', '$use']);

type StoreDelegateName = Extract<Uncapitalize<StoreModelName>, keyof ScopedPrismaClient>;
export type TenantDbTransactionClient = Pick<ScopedPrismaClient, StoreDelegateName> & {
  lockCustomerSessionFamily(familyId: string): Promise<void>;
};
export type TenantDbClient = TenantDbTransactionClient & {
  $transaction<R>(
    callback: (transaction: TenantDbTransactionClient) => Promise<R>,
    options?: {
      maxWait?: number;
      timeout?: number;
      isolationLevel?: Prisma.TransactionIsolationLevel;
    },
  ): Promise<R>;
};

function modelNameForDelegate(delegateName: string): string | undefined {
  const model = [...getStoreOwnedModels(), ...GLOBAL_MODELS].find(
    (candidate) => candidate.charAt(0).toLowerCase() + candidate.slice(1) === delegateName,
  );
  return model;
}

function propertyError(property: string): Error {
  if (blockedRawMethods.has(property)) {
    return new Error('Raw database operations are not available through TenantDbService.');
  }
  if (blockedLifecycleMethods.has(property)) {
    return new Error(
      `Prisma lifecycle method ${property} is not available through TenantDbService.`,
    );
  }

  const modelName = modelNameForDelegate(property);
  if (isGlobalModel(modelName ?? '')) {
    return new Error(
      `Global model ${modelName} is not available through TenantDbService. Use an explicitly approved global service.`,
    );
  }

  return new Error(`Property ${property} is not available through TenantDbService.`);
}

function createTransactionFacade(client: object): TenantDbTransactionClient {
  const transaction = client as Prisma.TransactionClient;
  return new Proxy(
    {},
    {
      get(_target, property) {
        if (property === 'lockCustomerSessionFamily') {
          // Justification: PostgreSQL advisory transaction locks serialize session-family rotation and revocation.
          // This narrow operation avoids exposing raw SQL through the tenant database facade.
          return (familyId: string): Promise<void> =>
            transaction
              .$queryRaw(
                Prisma.sql`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtextextended(${`customer:${familyId}`}, 0))) AS family_lock`,
              )
              .then(() => undefined);
        }
        if (typeof property !== 'string' || !storeDelegateNameSet.has(property)) {
          throw propertyError(String(property));
        }
        return Reflect.get(client, property, client) as unknown;
      },
    },
  ) as TenantDbTransactionClient;
}

function createTenantFacade(client: ScopedPrismaClient): TenantDbClient {
  return new Proxy(
    {},
    {
      get(_target, property) {
        if (property === '$transaction') {
          return <R>(
            callback: (transaction: TenantDbTransactionClient) => Promise<R>,
            options?: {
              maxWait?: number;
              timeout?: number;
              isolationLevel?: Prisma.TransactionIsolationLevel;
            },
          ): Promise<R> =>
            client.$transaction(
              async (transactionClient) => callback(createTransactionFacade(transactionClient)),
              options,
            );
        }

        if (typeof property !== 'string' || !storeDelegateNameSet.has(property)) {
          throw propertyError(String(property));
        }
        return Reflect.get(client, property, client) as unknown;
      },
    },
  ) as TenantDbClient;
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

@Injectable()
export class TenantDbService {
  private readonly ambientClient: TenantDbClient;
  private readonly storeClients = new Map<string, TenantDbClient>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {
    this.ambientClient = createTenantFacade(
      createScopedClient(this.prisma, () => this.tenantContext.requireStore().id),
    );
  }

  get db(): TenantDbClient {
    return this.ambientClient;
  }

  forStore(storeId: string): TenantDbClient {
    if (!isUuid(storeId))
      throw new Error('TenantDbService.forStore requires a valid UUID storeId.');

    const existing = this.storeClients.get(storeId);
    if (existing) {
      this.storeClients.delete(storeId);
      this.storeClients.set(storeId, existing);
      return existing;
    }

    if (this.storeClients.size >= 100) {
      const oldestStoreId = this.storeClients.keys().next().value;
      if (oldestStoreId !== undefined) this.storeClients.delete(oldestStoreId);
    }

    const client = createTenantFacade(createScopedClient(this.prisma, () => storeId));
    this.storeClients.set(storeId, client);
    return client;
  }

  transaction<R>(
    callback: (transaction: TenantDbTransactionClient) => Promise<R>,
    options?: {
      maxWait?: number;
      timeout?: number;
      isolationLevel?: Prisma.TransactionIsolationLevel;
    },
  ): Promise<R> {
    return this.db.$transaction(callback, options);
  }
}
