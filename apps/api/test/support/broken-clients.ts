import type { PrismaClient } from '../../src/generated/prisma/client.js';
import type { TenantDbClient } from '../../src/infra/database/tenant-db.service.js';
import { getStoreOwnedModels } from '../../src/infra/database/model-registry.js';
import { scopeOperationArguments } from '../../src/infra/database/scoped-client.js';

export type ScopedClientFault = 'noReadFilter' | 'noWriteFilter' | 'noCreateCheck' | 'staleStore';

const readOperations = new Set([
  'findMany',
  'findFirst',
  'findFirstOrThrow',
  'findUnique',
  'findUniqueOrThrow',
  'count',
  'aggregate',
  'groupBy',
]);
const createOperations = new Set(['create', 'createMany', 'createManyAndReturn']);
const storeOwnedModels = new Set<string>(getStoreOwnedModels());

export function createBrokenClient(
  base: PrismaClient,
  initialStoreId: string,
  fault: ScopedClientFault,
  resolveRequestedStore: () => string = () => initialStoreId,
): TenantDbClient {
  return base.$extends({
    name: `intentional-test-mutant-${fault}`,
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          const requestedStoreId =
            fault === 'staleStore' ? initialStoreId : resolveRequestedStore();
          const shouldSkipScope =
            (fault === 'noReadFilter' && readOperations.has(operation)) ||
            (fault === 'noWriteFilter' && !readOperations.has(operation)) ||
            (fault === 'noCreateCheck' && createOperations.has(operation));
          const scopedArgs =
            !shouldSkipScope && storeOwnedModels.has(model)
              ? scopeOperationArguments(model, operation, args, requestedStoreId)
              : args;
          return query(scopedArgs as typeof args);
        },
      },
    },
  }) as unknown as TenantDbClient;
}
