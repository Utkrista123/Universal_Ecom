import { describe, expect, it, vi } from 'vitest';
import { TenantContextService } from '../../common/tenancy/tenant-context.js';
import type { PrismaService } from './prisma.service.js';
import { runScopedQuery } from './scoped-client.js';
import { TenantDbService } from './tenant-db.service.js';

const storeId = '0193d5e0-6c48-7c22-84a1-923100000001';

function createService(context = new TenantContextService()): TenantDbService {
  const callStoreSettings = (operation: string, args: unknown) => {
    return runScopedQuery(
      'StoreSettings',
      operation,
      args,
      async (scopedArgs) => scopedArgs,
      () => context.requireStore().id,
    );
  };
  const delegate = {
    findMany: (args: unknown = {}) => callStoreSettings('findMany', args),
  };
  const extendedClient = {
    storeDomain: delegate,
    storeSettings: delegate,
    storeApiKey: delegate,
    $transaction: async <Result>(
      callback: (transaction: object) => Promise<Result>,
    ): Promise<Result> => callback(extendedClient),
  };
  const base = {
    $extends: () => extendedClient,
  };

  return new TenantDbService(base as unknown as PrismaService, context);
}

describe('TenantDbService facade', () => {
  it('resolves the ambient tenant when the query runs and fails clearly without context', async () => {
    const service = createService();
    await expect(service.db.storeSettings.findMany()).rejects.toThrow('Tenant context is missing.');
  });

  it('blocks global models, raw operations, and Prisma lifecycle methods', () => {
    const service = createService();
    const properties = [
      'store',
      'appMeta',
      'user',
      'membership',
      'staffSession',
      '$queryRaw',
      '$queryRawUnsafe',
      '$executeRaw',
      '$executeRawUnsafe',
      '$runCommandRaw',
      '$connect',
      '$disconnect',
      '$on',
      '$extends',
      '$use',
    ];

    for (const property of properties) {
      expect(() => Reflect.get(service.db, property)).toThrow();
    }
    expect(() => Reflect.get(service.db, 'store')).toThrow(/Global model Store/);
    expect(() => Reflect.get(service.db, '$queryRaw')).toThrow(/Raw database operations/);
  });

  it('validates and caches fixed-store facades', () => {
    const service = createService();
    expect(() => service.forStore('not-a-uuid')).toThrow(/valid UUID storeId/);
    expect(service.forStore(storeId)).toBe(service.forStore(storeId));
  });

  it('passes a restricted facade into interactive transactions', async () => {
    const context = new TenantContextService();
    const service = createService(context);
    const transactionCallback = vi.fn(
      async (transaction: { storeSettings: { findMany: () => unknown } }) => {
        await transaction.storeSettings.findMany();
      },
    );

    await context.runWithContext(() => {
      context.setStore({
        id: storeId,
        slug: 'test-store',
        name: 'Test Store',
        status: 'ACTIVE',
        currency: 'NPR',
        timezone: 'Asia/Kathmandu',
        defaultLocale: 'en',
        settings: {
          contactEmail: null,
          contactPhone: null,
          primaryColor: null,
          logoUrl: null,
          supportedLocales: ['en'],
          flatShippingAmount: 0,
          freeShippingThreshold: null,
          cashOnDeliveryEnabled: false,
        },
      });
      return service.transaction(transactionCallback);
    });

    expect(transactionCallback).toHaveBeenCalledOnce();
  });
});
