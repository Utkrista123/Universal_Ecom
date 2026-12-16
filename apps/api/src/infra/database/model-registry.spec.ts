import { describe, expect, it } from 'vitest';
import {
  GLOBAL_MODELS,
  assertAllModelsClassified,
  getStoreOwnedModels,
  isGlobalModel,
  isStoreOwnedModel,
} from './model-registry.js';

describe('model registry', () => {
  it('classifies global and store-owned models from generated scalar field enums', () => {
    expect(GLOBAL_MODELS).toEqual(['Store', 'AppMeta']);
    expect(isGlobalModel('Store')).toBe(true);
    expect(isGlobalModel('AppMeta')).toBe(true);
    expect(isStoreOwnedModel('Store')).toBe(false);
    expect(isStoreOwnedModel('AppMeta')).toBe(false);
    expect(isStoreOwnedModel('StoreSettings')).toBe(true);
    expect(isStoreOwnedModel('StoreDomain')).toBe(true);
    expect(isStoreOwnedModel('StoreApiKey')).toBe(true);
    expect(getStoreOwnedModels()).toEqual(['StoreDomain', 'StoreSettings', 'StoreApiKey']);
    expect(() => assertAllModelsClassified()).not.toThrow();
  });

  it('reports fake unclassified models and missing global models', () => {
    expect(() => assertAllModelsClassified(['Store', 'AppMeta', 'UnclassifiedModel'])).toThrow(
      /UnclassifiedModel/,
    );
    expect(() => assertAllModelsClassified(['AppMeta'])).toThrow(/Missing global models: Store/);
  });
});
