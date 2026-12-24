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
  const host = `${slug}.localhost`;
  const generatedKey = generateStoreKey();
  const store = await prisma.store.create({
    data: {
      orderCounter: { create: {} },
      slug,
      name: `E2E ${slug}`,
      currency: 'NPR',
      timezone: 'Asia/Kathmandu',
    },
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
    await cleanupStoresById(prisma, [store.id]);
    throw error;
  }
}

export async function cleanupTestStoreFixtures(
  prisma: PrismaService,
  stores: readonly TestStoreFixture[],
): Promise<void> {
  await cleanupStoresById(
    prisma,
    stores.map((store) => store.id),
  );
}

export async function cleanupStoresById(
  prisma: PrismaService,
  storeIds: readonly string[],
): Promise<void> {
  if (storeIds.length === 0) return;

  await prisma.$transaction(async (tx) => {
    const checkoutRows = { where: { storeId: { in: [...storeIds] } } };
    await tx.checkoutIdempotency.deleteMany(checkoutRows);
    await tx.orderEvent.deleteMany(checkoutRows);
    await tx.orderItem.deleteMany(checkoutRows);
    await tx.order.deleteMany(checkoutRows);
    await tx.cartItem.deleteMany(checkoutRows);
    await tx.cart.deleteMany(checkoutRows);
    await tx.orderCounter.deleteMany(checkoutRows);
    await tx.productImage.deleteMany({ where: { storeId: { in: [...storeIds] } } });
    await tx.inventoryLevel.deleteMany({ where: { storeId: { in: [...storeIds] } } });
    await tx.variantOptionValue.deleteMany({ where: { storeId: { in: [...storeIds] } } });
    await tx.productOptionValue.deleteMany({ where: { storeId: { in: [...storeIds] } } });
    await tx.productOption.deleteMany({ where: { storeId: { in: [...storeIds] } } });
    await tx.variant.deleteMany({ where: { storeId: { in: [...storeIds] } } });
    await tx.productSlug.deleteMany({ where: { storeId: { in: [...storeIds] } } });
    await tx.product.deleteMany({ where: { storeId: { in: [...storeIds] } } });

    while (true) {
      const categories = await tx.category.findMany({
        where: { storeId: { in: [...storeIds] } },
        select: { id: true, parentId: true },
      });
      if (categories.length === 0) break;
      const parentIds = new Set(
        categories.flatMap(({ parentId }) => (parentId === null ? [] : [parentId])),
      );
      const leaves = categories.filter(({ id }) => !parentIds.has(id)).map(({ id }) => id);
      if (leaves.length === 0)
        throw new Error('Cannot clean up a cyclic category fixture for the selected stores.');
      await tx.category.deleteMany({ where: { id: { in: leaves } } });
    }

    await tx.customerSession.deleteMany({ where: { storeId: { in: [...storeIds] } } });
    await tx.customer.deleteMany({ where: { storeId: { in: [...storeIds] } } });
    await tx.storeApiKey.deleteMany({ where: { storeId: { in: [...storeIds] } } });
    await tx.storeSettings.deleteMany({ where: { storeId: { in: [...storeIds] } } });
    await tx.storeDomain.deleteMany({ where: { storeId: { in: [...storeIds] } } });
    await tx.store.deleteMany({ where: { id: { in: [...storeIds] } } });
  });
}
