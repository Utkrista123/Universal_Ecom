import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { getStoreOwnedModels } from '../../src/infra/database/model-registry.js';
import { TenantDbService } from '../../src/infra/database/tenant-db.service.js';
import { PrismaService } from '../../src/infra/database/prisma.service.js';
import type { StoreModelName } from '../../src/infra/database/scoped-client.js';
import { closeTestApp, createTestApp } from '../support/create-test-app.js';
import { createBrokenClient, type ScopedClientFault } from '../support/broken-clients.js';
import { checkModelIsolation } from '../support/isolation-harness.js';
import { fixtures, type TestStore } from '../support/isolation-fixtures.js';

const faults: ScopedClientFault[] = [
  'noReadFilter',
  'noWriteFilter',
  'noCreateCheck',
  'staleStore',
];
const expectedFailureCheck: Record<ScopedClientFault, string> = {
  noReadFilter: 'findMany filters the other store',
  noWriteFilter: 'update cannot touch the other store',
  noCreateCheck: 'create rejects a different storeId',
  staleStore: 'fixture creation succeeds for both stores',
};

async function createStore(prisma: PrismaService, stores: TestStore[]): Promise<void> {
  const slug = `m-${randomBytes(6).toString('hex')}`;
  const row = await prisma.store.create({
    data: { slug, name: `Mutant ${slug}`, currency: 'NPR' },
    select: { id: true },
  });
  stores.push({ id: row.id, slug });
  await prisma.storeDomain.create({
    data: { storeId: row.id, host: `domain-${slug}.localhost`, isPrimary: true },
  });
  await prisma.storeSettings.create({
    data: { storeId: row.id, contactEmail: `hello-${slug}@mutant.test` },
  });
}

async function cleanupStores(prisma: PrismaService, stores: readonly TestStore[]): Promise<void> {
  const storeIds = stores.map(({ id }) => id);
  if (storeIds.length === 0) return;
  await prisma.$transaction([
    prisma.storeApiKey.deleteMany({ where: { storeId: { in: storeIds } } }),
    prisma.storeSettings.deleteMany({ where: { storeId: { in: storeIds } } }),
    prisma.storeDomain.deleteMany({ where: { storeId: { in: storeIds } } }),
    prisma.store.deleteMany({ where: { id: { in: storeIds } } }),
  ]);
}

describe('isolation harness detects deliberately broken scoped clients', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let tenantDb: TenantDbService;

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    tenantDb = app.get(TenantDbService);
  });
  afterAll(async () => closeTestApp(app));

  it.each(faults.flatMap((fault) => getStoreOwnedModels().map((model) => [fault, model] as const)))(
    'detects %s for %s',
    async (fault, model: StoreModelName) => {
      const stores: TestStore[] = [];
      try {
        await createStore(prisma, stores);
        await createStore(prisma, stores);
        const [storeA, storeB] = stores;
        if (!storeA || !storeB) throw new Error('Expected two mutant test stores.');
        const clientForStore = (storeId: string) =>
          createBrokenClient(prisma, storeA.id, fault, () => storeId);
        await expect(
          checkModelIsolation(model, {
            baseClient: prisma,
            clientForStore,
            fixtures,
            storeA,
            storeB,
          }),
        ).rejects.toThrow(`${model} isolation check failed (${expectedFailureCheck[fault]})`);
      } finally {
        await cleanupStores(prisma, stores);
      }
    },
  );

  it.each(getStoreOwnedModels())('accepts the real scoped client for %s', async (model) => {
    const stores: TestStore[] = [];
    try {
      await createStore(prisma, stores);
      await createStore(prisma, stores);
      const [storeA, storeB] = stores;
      if (!storeA || !storeB) throw new Error('Expected two real-client stores.');
      await expect(
        checkModelIsolation(model, {
          baseClient: prisma,
          clientForStore: (storeId) => tenantDb.forStore(storeId),
          fixtures,
          storeA,
          storeB,
        }),
      ).resolves.toBeUndefined();
    } finally {
      await cleanupStores(prisma, stores);
    }
  });
});
