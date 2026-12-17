import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { getStoreOwnedModels } from '../../src/infra/database/model-registry.js';
import { TenantDbService } from '../../src/infra/database/tenant-db.service.js';
import { PrismaService } from '../../src/infra/database/prisma.service.js';
import { closeTestApp, createTestApp } from '../support/create-test-app.js';
import { checkModelIsolation } from '../support/isolation-harness.js';
import { fixtures, type TestStore } from '../support/isolation-fixtures.js';

async function createStore(prisma: PrismaService, stores: TestStore[]): Promise<void> {
  const slug = `t-${randomBytes(6).toString('hex')}`;
  const store = await prisma.store.create({
    data: { slug, name: `Isolation ${slug}`, currency: 'NPR' },
    select: { id: true },
  });
  stores.push({ id: store.id, slug });
  await prisma.storeDomain.create({
    data: { storeId: store.id, host: `domain-${slug}.localhost`, isPrimary: true },
  });
  await prisma.storeSettings.create({
    data: { storeId: store.id, contactEmail: `hello-${slug}@isolation.test` },
  });
}

async function cleanupStores(prisma: PrismaService, storeIds: readonly string[]): Promise<void> {
  if (storeIds.length === 0) return;
  await prisma.$transaction([
    prisma.storeApiKey.deleteMany({ where: { storeId: { in: [...storeIds] } } }),
    prisma.storeSettings.deleteMany({ where: { storeId: { in: [...storeIds] } } }),
    prisma.storeDomain.deleteMany({ where: { storeId: { in: [...storeIds] } } }),
    prisma.store.deleteMany({ where: { id: { in: [...storeIds] } } }),
  ]);
}

describe('tenant-scoped database isolation', () => {
  let app: NestExpressApplication | undefined;
  let prisma: PrismaService;
  let tenantDb: TenantDbService;

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    tenantDb = app.get(TenantDbService);
  });

  afterAll(async () => closeTestApp(app));

  it('has a fixture factory for every generated store-owned model', () => {
    for (const model of getStoreOwnedModels()) {
      expect(Object.hasOwn(fixtures, model), `Add an isolation fixture for model ${model}`).toBe(
        true,
      );
    }
  });

  it.each(getStoreOwnedModels())('keeps reads and writes isolated for %s', async (model) => {
    const stores: TestStore[] = [];
    try {
      await createStore(prisma, stores);
      await createStore(prisma, stores);
      const [storeA, storeB] = stores;
      if (!storeA || !storeB) throw new Error(`Expected two stores for model ${model}.`);
      await checkModelIsolation(model, {
        baseClient: prisma,
        clientForStore: (storeId) => tenantDb.forStore(storeId),
        fixtures,
        storeA,
        storeB,
      });
    } finally {
      await cleanupStores(
        prisma,
        stores.map(({ id }) => id),
      );
    }
  });
});
