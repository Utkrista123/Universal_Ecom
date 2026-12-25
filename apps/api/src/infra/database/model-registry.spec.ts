import { Prisma } from '../../generated/prisma/client.js';
import { describe, expect, it } from 'vitest';
import {
  GLOBAL_MODELS,
  GLOBAL_MODELS_WITH_STORE_ID,
  assertAllModelsClassified,
  getStoreOwnedModels,
  isGlobalModel,
  isStoreOwnedModel,
} from './model-registry.js';

describe('model registry', () => {
  it('classifies global and store-owned models from generated scalar field enums', () => {
    expect(GLOBAL_MODELS).toEqual([
      'Store',
      'AppMeta',
      'User',
      'Membership',
      'StaffSession',
      'AuditLog',
    ]);
    expect(GLOBAL_MODELS_WITH_STORE_ID).toEqual(['Membership', 'AuditLog']);
    for (const model of GLOBAL_MODELS) {
      expect(isGlobalModel(model)).toBe(true);
      expect(isStoreOwnedModel(model)).toBe(false);
    }
    expect(isStoreOwnedModel('StoreSettings')).toBe(true);
    expect(isStoreOwnedModel('StoreDomain')).toBe(true);
    expect(isStoreOwnedModel('StoreApiKey')).toBe(true);
    expect(isStoreOwnedModel('Customer')).toBe(true);
    expect(isStoreOwnedModel('CustomerSession')).toBe(true);
    expect(getStoreOwnedModels().sort()).toEqual([
      'Cart',
      'CartItem',
      'Category',
      'CheckoutIdempotency',
      'Customer',
      'CustomerSession',
      'InventoryLevel',
      'Order',
      'OrderCounter',
      'OrderEvent',
      'OrderItem',
      'Product',
      'ProductImage',
      'ProductOption',
      'ProductOptionValue',
      'ProductSlug',
      'StoreApiKey',
      'StoreDomain',
      'StoreSettings',
      'Variant',
      'VariantOptionValue',
    ]);
    expect(() => assertAllModelsClassified()).not.toThrow();
  });

  it('reports an unclassified non-global model', () => {
    expect(() =>
      assertAllModelsClassified([...Object.values(Prisma.ModelName), 'UnclassifiedModel']),
    ).toThrow(/UnclassifiedModel/);
  });

  it('requires global models with storeId to be listed in the exception allowlist', () => {
    expect(() =>
      assertAllModelsClassified(
        Object.values(Prisma.ModelName),
        [...GLOBAL_MODELS, 'StoreDomain'],
        GLOBAL_MODELS_WITH_STORE_ID,
      ),
    ).toThrow(/Global models with storeId need an exception entry: StoreDomain/);
  });

  it('rejects global and exception entries missing from the schema or invalid exceptions', () => {
    expect(() =>
      assertAllModelsClassified(
        Object.values(Prisma.ModelName),
        [...GLOBAL_MODELS, 'MissingGlobal'],
        GLOBAL_MODELS_WITH_STORE_ID,
      ),
    ).toThrow(/Global entries not in schema: MissingGlobal/);
    expect(() =>
      assertAllModelsClassified(Object.values(Prisma.ModelName), GLOBAL_MODELS, [
        ...GLOBAL_MODELS_WITH_STORE_ID,
        'Store',
      ]),
    ).toThrow(/Invalid GLOBAL_MODELS_WITH_STORE_ID entries: Store/);
    expect(() =>
      assertAllModelsClassified(Object.values(Prisma.ModelName), GLOBAL_MODELS, [
        ...GLOBAL_MODELS_WITH_STORE_ID,
        'MissingException',
      ]),
    ).toThrow(/Invalid GLOBAL_MODELS_WITH_STORE_ID entries: MissingException/);
  });
});
