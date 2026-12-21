import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DEMO_STORE_KEYS, seedDemoStores } from '../src/seed/seed.js';
import { hashStoreKey } from '../src/modules/stores/store-key.js';
import { PrismaService } from '../src/infra/database/prisma.service.js';
import { closeTestApp, createTestApp } from './support/create-test-app.js';
import { assertDemoSeedEnvironment } from '../src/seed/seed-safety.js';

const demoSlugs = ['store-a', 'store-b'];
const demoUserEmails = [
  'platform@example.test',
  'owner-a@example.test',
  'staff-a@example.test',
  'owner-b@example.test',
  'multi@example.test',
];

async function cleanupDemoSeedData(prisma: PrismaService): Promise<void> {
  const [stores, users] = await Promise.all([
    prisma.store.findMany({ where: { slug: { in: demoSlugs } }, select: { id: true } }),
    prisma.user.findMany({ where: { email: { in: demoUserEmails } }, select: { id: true } }),
  ]);
  const storeIds = stores.map(({ id }) => id);
  const userIds = users.map(({ id }) => id);
  await prisma.customerSession.deleteMany({ where: { storeId: { in: storeIds } } });
  await prisma.customer.deleteMany({ where: { storeId: { in: storeIds } } });
  await prisma.staffSession.deleteMany({
    where: { OR: [{ userId: { in: userIds } }, { activeStoreId: { in: storeIds } }] },
  });
  await prisma.membership.deleteMany({
    where: { OR: [{ storeId: { in: storeIds } }, { userId: { in: userIds } }] },
  });
  await prisma.user.deleteMany({ where: { email: { in: demoUserEmails } } });
  await prisma.productImage.deleteMany({ where: { storeId: { in: storeIds } } });
  await prisma.inventoryLevel.deleteMany({ where: { storeId: { in: storeIds } } });
  await prisma.variant.deleteMany({ where: { storeId: { in: storeIds } } });
  await prisma.product.deleteMany({ where: { storeId: { in: storeIds } } });
  await prisma.category.deleteMany({
    where: { storeId: { in: storeIds }, parentId: { not: null } },
  });
  await prisma.category.deleteMany({ where: { storeId: { in: storeIds } } });
  await prisma.storeApiKey.deleteMany({ where: { storeId: { in: storeIds } } });
  await prisma.storeSettings.deleteMany({ where: { storeId: { in: storeIds } } });
  await prisma.storeDomain.deleteMany({ where: { storeId: { in: storeIds } } });
  await prisma.store.deleteMany({ where: { id: { in: storeIds } } });
}

describe('demo store seed', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => closeTestApp(app));

  it('is idempotent and stores only demo key hashes', async () => {
    const prisma = app.get(PrismaService);

    try {
      assertDemoSeedEnvironment(process.env.NODE_ENV, process.env.DATABASE_URL);
      await cleanupDemoSeedData(prisma);
      await seedDemoStores(prisma);
      await seedDemoStores(prisma);

      const stores = await prisma.store.findMany({
        where: { slug: { in: demoSlugs } },
        orderBy: { slug: 'asc' },
      });
      const storeIds = stores.map((store) => store.id);
      const [domains, settings, keys] = await Promise.all([
        prisma.storeDomain.findMany({
          where: { storeId: { in: storeIds } },
          orderBy: { host: 'asc' },
        }),
        prisma.storeSettings.findMany({
          where: { storeId: { in: storeIds } },
          orderBy: { contactEmail: 'asc' },
        }),
        prisma.storeApiKey.findMany({
          where: { storeId: { in: storeIds } },
          orderBy: { keyPrefix: 'asc' },
        }),
      ]);

      expect(stores).toHaveLength(2);
      expect(
        stores.map(({ slug, name, currency, timezone }) => ({ slug, name, currency, timezone })),
      ).toEqual([
        { slug: 'store-a', name: 'Store A', currency: 'NPR', timezone: 'Asia/Kathmandu' },
        { slug: 'store-b', name: 'Store B', currency: 'NPR', timezone: 'Asia/Kathmandu' },
      ]);
      expect(domains).toHaveLength(2);
      expect(
        domains.map(({ host, isPrimary, verifiedAt }) => ({ host, isPrimary, verifiedAt })),
      ).toEqual([
        { host: 'store-a.localhost', isPrimary: true, verifiedAt: expect.any(Date) },
        { host: 'store-b.localhost', isPrimary: true, verifiedAt: expect.any(Date) },
      ]);
      expect(settings).toHaveLength(2);
      expect(
        settings.map(({ contactEmail, primaryColor }) => ({ contactEmail, primaryColor })),
      ).toEqual([
        { contactEmail: 'hello@store-a.example', primaryColor: '#3157A4' },
        { contactEmail: 'hello@store-b.example', primaryColor: '#9B3D6B' },
      ]);
      expect(keys).toHaveLength(2);
      expect(keys.map(({ keyPrefix, keyHash, name }) => ({ keyPrefix, keyHash, name }))).toEqual([
        {
          keyPrefix: DEMO_STORE_KEYS['store-a'].slice(0, 11),
          keyHash: hashStoreKey(DEMO_STORE_KEYS['store-a']),
          name: 'Demo storefront',
        },
        {
          keyPrefix: DEMO_STORE_KEYS['store-b'].slice(0, 11),
          keyHash: hashStoreKey(DEMO_STORE_KEYS['store-b']),
          name: 'Demo storefront',
        },
      ]);
      for (const key of keys) {
        expect(key.keyHash).toMatch(/^[a-f0-9]{64}$/);
        expect(key.keyHash).not.toBe(DEMO_STORE_KEYS['store-a']);
        expect(key.keyHash).not.toBe(DEMO_STORE_KEYS['store-b']);
      }
      expect(JSON.stringify(keys)).not.toContain(DEMO_STORE_KEYS['store-a']);
      expect(JSON.stringify(keys)).not.toContain(DEMO_STORE_KEYS['store-b']);
    } finally {
      await cleanupDemoSeedData(prisma);
    }
  });
});
