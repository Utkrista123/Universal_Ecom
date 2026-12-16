import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';

export const GLOBAL_MODELS = ['Store', 'AppMeta'] as const;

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

export function assertAllModelsClassified(models: readonly string[] = modelNames): void {
  const missingGlobals = GLOBAL_MODELS.filter((modelName) => !models.includes(modelName));
  const unclassified = models.filter(
    (modelName) => !isGlobalModel(modelName) && !scalarFieldsFor(modelName).includes('storeId'),
  );

  if (missingGlobals.length > 0 || unclassified.length > 0) {
    const details = [
      ...(missingGlobals.length > 0 ? [`Missing global models: ${missingGlobals.join(', ')}`] : []),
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
