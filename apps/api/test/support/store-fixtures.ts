import { randomBytes } from 'node:crypto';
import { generateStoreKey } from '../../src/modules/stores/store-key.js';
import { PrismaService } from '../../src/infra/database/prisma.service.js';

export interface TestStoreFixture {
  id: string;
  slug: string;
  host: string;
  key: string;
}

export async function createTestStoreFixture(prisma: PrismaService): Promise<TestStoreFixture> {
  const slug = `t-${randomBytes(6).toString('hex')}`;
  const host = `domain-${slug}.localhost`;
  const generatedKey = generateStoreKey();
  const store = await prisma.store.create({
    data: { slug, name: `E2E ${slug}`, currency: 'NPR', timezone: 'Asia/Kathmandu' },
    select: { id: true },
  });

  try {
    await prisma.storeDomain.create({
      data: { storeId: store.id, host, isPrimary: true, verifiedAt: new Date() },
    });
    await prisma.storeSettings.create({
      data: {
        storeId: store.id,
        contactEmail: `hello@${slug}.example`,
        primaryColor: '#345678',
      },
    });
    await prisma.storeApiKey.create({
      data: {
        storeId: store.id,
        name: 'E2E storefront',
        keyPrefix: generatedKey.prefix,
        keyHash: generatedKey.hash,
      },
    });

    return { id: store.id, slug, host, key: generatedKey.key };
  } catch (error) {
    await prisma.$transaction([
      prisma.storeApiKey.deleteMany({ where: { storeId: store.id } }),
      prisma.storeSettings.deleteMany({ where: { storeId: store.id } }),
      prisma.storeDomain.deleteMany({ where: { storeId: store.id } }),
      prisma.store.deleteMany({ where: { id: store.id } }),
    ]);
    throw error;
  }
}

export async function cleanupTestStoreFixtures(
  prisma: PrismaService,
  stores: readonly TestStoreFixture[],
): Promise<void> {
  const storeIds = stores.map((store) => store.id);
  if (storeIds.length === 0) return;

  await prisma.$transaction([
    prisma.storeApiKey.deleteMany({ where: { storeId: { in: storeIds } } }),
    prisma.storeSettings.deleteMany({ where: { storeId: { in: storeIds } } }),
    prisma.storeDomain.deleteMany({ where: { storeId: { in: storeIds } } }),
    prisma.store.deleteMany({ where: { id: { in: storeIds } } }),
  ]);
}
