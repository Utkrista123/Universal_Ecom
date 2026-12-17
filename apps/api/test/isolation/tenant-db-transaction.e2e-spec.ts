import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { TenantDbService } from '../../src/infra/database/tenant-db.service.js';
import { PrismaService } from '../../src/infra/database/prisma.service.js';
import { closeTestApp, createTestApp } from '../support/create-test-app.js';
import {
  cleanupTestStoreFixtures,
  createTestStoreFixture,
  type TestStoreFixture,
} from '../support/store-fixtures.js';

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

describe('tenant-scoped interactive transactions', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let tenantDb: TenantDbService;

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    tenantDb = app.get(TenantDbService);
  });

  afterAll(async () => closeTestApp(app));

  it('keeps the query extension in the transaction and rolls back cross-store writes', async () => {
    const stores: TestStoreFixture[] = [];
    try {
      stores.push(await createTestStoreFixture(prisma));
      stores.push(await createTestStoreFixture(prisma));
      const [storeA, storeB] = stores;
      if (!storeA || !storeB) throw new Error('Expected two test stores.');

      const dbA = tenantDb.forStore(storeA.id);
      const dbB = tenantDb.forStore(storeB.id);
      const existingB = await dbB.storeApiKey.create({
        data: {
          storeId: storeB.id,
          name: 'transaction comparison',
          keyPrefix: 'txn-b',
          keyHash: hash(`${storeB.slug}-transaction-existing`),
        },
        select: { id: true },
      });
      const attemptedKeyHash = hash(`${storeA.slug}-rolled-back`);

      await expect(
        dbA.$transaction(async (transaction) => {
          const created = await transaction.storeApiKey.create({
            data: {
              storeId: storeA.id,
              name: 'transaction row',
              keyPrefix: 'txn-a',
              keyHash: attemptedKeyHash,
            },
            select: { id: true },
          });
          expect(
            await transaction.storeApiKey.findUnique({
              where: { id: created.id },
              select: { id: true },
            }),
          ).toEqual({ id: created.id });
          expect(
            await transaction.storeApiKey.findMany({
              where: { keyHash: hash(`${storeB.slug}-transaction-existing`) },
              select: { id: true },
            }),
          ).toEqual([]);

          return transaction.storeApiKey.create({
            data: {
              storeId: storeB.id,
              name: 'wrong tenant write',
              keyPrefix: 'wrong',
              keyHash: hash(`${storeA.slug}-wrong-tenant`),
            },
          });
        }),
      ).rejects.toThrow('create data storeId must match the current tenant');

      expect(
        await prisma.storeApiKey.findUnique({ where: { keyHash: attemptedKeyHash } }),
      ).toBeNull();
      expect(await prisma.storeApiKey.findUnique({ where: { id: existingB.id } })).not.toBeNull();
    } finally {
      await cleanupTestStoreFixtures(prisma, stores);
    }
  });
});
