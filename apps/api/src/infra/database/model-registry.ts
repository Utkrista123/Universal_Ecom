import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';

export const GLOBAL_MODELS = [
  'Store',
  'AppMeta',
  'User',
  'Membership',
  'StaffSession',
  'AuditLog',
] as const;

// Membership has a store_id for authorization scope but remains global identity data.
export const GLOBAL_MODELS_WITH_STORE_ID = ['Membership', 'AuditLog'] as const;

type GeneratedModelName = Prisma.ModelName;
export type StoreOwnedModelName = Exclude<GeneratedModelName, (typeof GLOBAL_MODELS)[number]>;

const modelNames = Object.values(Prisma.ModelName) as GeneratedModelName[];
const prismaRuntime = Prisma as unknown as Readonly<Record<string, unknown>>;

function scalarFieldsFor(modelName: string): readonly string[] {
  const scalarFields = prismaRuntime[`${modelName}ScalarFieldEnum`];
  if (scalarFields === null || typeof scalarFields !== 'object' || Array.isArray(scalarFields)) {
    return [];
  }

  return Object.values(scalarFields).filter((field): field is string => typeof field === 'string');
}

export function getStoreOwnedModels(): StoreOwnedModelName[] {
  return modelNames.filter(
    (modelName): modelName is StoreOwnedModelName =>
      !isGlobalModel(modelName) && scalarFieldsFor(modelName).includes('storeId'),
  );
}

export function isStoreOwnedModel(name: string): name is StoreOwnedModelName {
  return (
    !isGlobalModel(name) &&
    modelNames.includes(name as GeneratedModelName) &&
    scalarFieldsFor(name).includes('storeId')
  );
}

export function isGlobalModel(name: string): name is (typeof GLOBAL_MODELS)[number] {
  return GLOBAL_MODELS.some((modelName) => modelName === name);
}

export function assertAllModelsClassified(
  models: readonly string[] = modelNames,
  globalModels: readonly string[] = GLOBAL_MODELS,
  globalModelsWithStoreId: readonly string[] = GLOBAL_MODELS_WITH_STORE_ID,
): void {
  const missingGlobals = globalModels.filter((modelName) => !models.includes(modelName));
  const missingGlobalEntries = globalModels.filter(
    (modelName) => !modelNames.includes(modelName as GeneratedModelName),
  );
  const invalidExceptions = globalModelsWithStoreId.filter(
    (modelName) =>
      !globalModels.includes(modelName) ||
      !modelNames.includes(modelName as GeneratedModelName) ||
      !scalarFieldsFor(modelName).includes('storeId'),
  );
  const unexceptedGlobalStoreIds = globalModels.filter(
    (modelName) =>
      scalarFieldsFor(modelName).includes('storeId') &&
      !globalModelsWithStoreId.includes(modelName),
  );
  const unclassified = models.filter(
    (modelName) =>
      !globalModels.includes(modelName) && !scalarFieldsFor(modelName).includes('storeId'),
  );

  if (
    missingGlobals.length > 0 ||
    missingGlobalEntries.length > 0 ||
    invalidExceptions.length > 0 ||
    unexceptedGlobalStoreIds.length > 0 ||
    unclassified.length > 0
  ) {
    const details = [
      ...(missingGlobals.length > 0 ? [`Missing global models: ${missingGlobals.join(', ')}`] : []),
      ...(missingGlobalEntries.length > 0
        ? [`Global entries not in schema: ${missingGlobalEntries.join(', ')}`]
        : []),
      ...(invalidExceptions.length > 0
        ? [`Invalid GLOBAL_MODELS_WITH_STORE_ID entries: ${invalidExceptions.join(', ')}`]
        : []),
      ...(unexceptedGlobalStoreIds.length > 0
        ? [
            `Global models with storeId need an exception entry: ${unexceptedGlobalStoreIds.join(', ')}`,
          ]
        : []),
      ...(unclassified.length > 0
        ? [`Models need a storeId field or GLOBAL_MODELS entry: ${unclassified.join(', ')}`]
        : []),
    ];
    throw new Error(`Prisma model classification is incomplete. ${details.join('. ')}`);
  }
}

@Injectable()
export class ModelClassificationCheck implements OnApplicationBootstrap {
  onApplicationBootstrap(): void {
    assertAllModelsClassified();
  }
}
