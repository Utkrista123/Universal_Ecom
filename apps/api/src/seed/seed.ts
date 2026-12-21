import { PrismaPg } from '@prisma/adapter-pg';
import { config as loadEnvironmentFile } from 'dotenv';
import { PrismaClient } from '../generated/prisma/client.js';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import process from 'node:process';
import { validateEnvironment } from '../config/env.schema.js';
import { hashStoreKey, isWellFormedStoreKey } from '../modules/stores/store-key.js';
import { PasswordService } from '../common/auth/password.service.js';
import { assertDemoSeedEnvironment, SeedSafetyError } from './seed-safety.js';
import { TenantContextService } from '../common/tenancy/tenant-context.js';
import { TenantDbService } from '../infra/database/tenant-db.service.js';
import type { PrismaService } from '../infra/database/prisma.service.js';
import { demoCatalogs, demoImageUrl } from './demo-catalog.js';

export const DEMO_STORE_KEYS = {
  'store-a': `pk_demo_store_a_${'0'.repeat(24)}`,
  'store-b': `pk_demo_store_b_${'0'.repeat(24)}`,
} as const;

const demoStores = [
  {
    slug: 'store-a',
    freeShippingThreshold: 500000,
    name: 'Store A',
    host: 'store-a.localhost',
    primaryColor: '#3157A4',
    contactEmail: 'hello@store-a.example',
    key: DEMO_STORE_KEYS['store-a'],
  },
  {
    slug: 'store-b',
    freeShippingThreshold: null,
    name: 'Store B',
    host: 'store-b.localhost',
    primaryColor: '#9B3D6B',
    contactEmail: 'hello@store-b.example',
    key: DEMO_STORE_KEYS['store-b'],
  },
] as const;

const DEMO_ACCOUNT_PASSWORD = 'Demo-Password-1234'; // Fake password for local development only.

export interface DemoStoreSeedResult {
  slug: string;
  host: string;
  keyPrefix: string;
  status: 'created' | 'already existed';
}

export interface DemoIdentitySeedResult {
  email: string;
  roles: string;
  stores: string;
  status: 'created' | 'already existed';
}

export interface DemoCatalogSeedResult {
  storeSlug: string;
  categories: number;
  products: { draft: number; active: number; archived: number };
  variants: number;
  images: number;
}

export interface DemoSeedResult {
  stores: DemoStoreSeedResult[];
  identities: DemoIdentitySeedResult[];
  catalogs: DemoCatalogSeedResult[];
}

export async function seedDemoStores(prisma: PrismaClient): Promise<DemoSeedResult> {
  if (process.env.NODE_ENV === 'production') {
    throw new SeedSafetyError('Demo catalog seeding is refused when NODE_ENV is production.');
  }
  const results: DemoStoreSeedResult[] = [];

  for (const demoStore of demoStores) {
    if (!isWellFormedStoreKey(demoStore.key)) {
      throw new Error('Demo seed key configuration is invalid.');
    }

    const keyPrefix = demoStore.key.slice(0, 11);
    const keyHash = hashStoreKey(demoStore.key);
    const status = await prisma.$transaction(async (transaction) => {
      const existingStore = await transaction.store.findUnique({
        where: { slug: demoStore.slug },
        select: { id: true },
      });
      const store = await transaction.store.upsert({
        where: { slug: demoStore.slug },
        create: {
          slug: demoStore.slug,
          name: demoStore.name,
          currency: 'NPR',
          timezone: 'Asia/Kathmandu',
        },
        update: {},
      });

      await transaction.storeDomain.upsert({
        where: { host: demoStore.host },
        create: {
          storeId: store.id,
          host: demoStore.host,
          isPrimary: true,
          verifiedAt: new Date(),
        },
        update: {},
      });
      await transaction.orderCounter.upsert({
        where: { storeId: store.id },
        create: { storeId: store.id },
        update: {},
      });
      const checkoutSettings = {
        flatShippingAmount: 15000,
        freeShippingThreshold: demoStore.freeShippingThreshold,
        cashOnDeliveryEnabled: true,
      };
      await transaction.storeSettings.upsert({
        where: { storeId: store.id },
        create: {
          storeId: store.id,
          contactEmail: demoStore.contactEmail,
          primaryColor: demoStore.primaryColor,
          ...checkoutSettings,
        },
        update: checkoutSettings,
      });
      await transaction.storeApiKey.upsert({
        where: { keyHash },
        create: {
          storeId: store.id,
          name: 'Demo storefront',
          keyPrefix,
          keyHash,
        },
        update: {},
      });

      return existingStore ? 'already existed' : 'created';
    });

    results.push({ slug: demoStore.slug, host: demoStore.host, keyPrefix, status });
  }

  const catalogs = await seedDemoCatalogs(prisma);
  const identities = await seedDemoIdentities(prisma);
  return { stores: results, identities, catalogs };
}

async function seedDemoCatalogs(prisma: PrismaClient): Promise<DemoCatalogSeedResult[]> {
  if (process.env.NODE_ENV === 'production') {
    throw new SeedSafetyError('Demo catalog seeding is refused when NODE_ENV is production.');
  }

  const tenantDb = new TenantDbService(
    prisma as unknown as PrismaService,
    new TenantContextService(),
  );
  const summaries: DemoCatalogSeedResult[] = [];
  for (const storeSlug of ['store-a', 'store-b'] as const) {
    const store = await prisma.store.findUnique({
      where: { slug: storeSlug },
      select: { id: true },
    });
    if (!store) throw new Error(`Demo catalog seed could not find store ${storeSlug}.`);
    const db = tenantDb.forStore(store.id);
    const definition = demoCatalogs[storeSlug];
    const categoryIds = new Map<string, string>();

    for (const category of definition.categories) {
      const parentId = category.parentSlug ? categoryIds.get(category.parentSlug) : null;
      if (category.parentSlug && !parentId) {
        throw new Error(
          `Demo catalog seed for ${storeSlug} is missing parent category ${category.parentSlug}.`,
        );
      }
      try {
        const row = await db.category.upsert({
          where: { storeId_slug: { storeId: store.id, slug: category.slug } },
          create: {
            storeId: store.id,
            parentId,
            name: category.name,
            slug: category.slug,
            position: category.position,
          },
          update: {},
          select: { id: true },
        });
        categoryIds.set(category.slug, row.id);
      } catch (error) {
        throw new Error(
          `Demo catalog seed failed creating category ${storeSlug}/${category.slug}.`,
          {
            cause: error,
          },
        );
      }
    }

    for (const product of definition.products) {
      const categoryId = categoryIds.get(product.categorySlug);
      if (!categoryId) {
        throw new Error(
          `Demo catalog seed for ${storeSlug} is missing category ${product.categorySlug}.`,
        );
      }
      const status = product.status ?? 'ACTIVE';
      let productId: string;
      try {
        const row = await db.product.upsert({
          where: { storeId_slug: { storeId: store.id, slug: product.slug } },
          create: {
            storeId: store.id,
            categoryId,
            title: product.title,
            slug: product.slug,
            description: product.description,
            status,
            archivedAt: status === 'ARCHIVED' ? new Date() : null,
          },
          update: {},
          select: { id: true },
        });
        productId = row.id;
      } catch (error) {
        throw new Error(`Demo catalog seed failed creating product ${storeSlug}/${product.slug}.`, {
          cause: error,
        });
      }

      for (const variant of product.variants) {
        let variantId: string;
        try {
          const row = await db.variant.upsert({
            where: { storeId_sku: { storeId: store.id, sku: variant.sku } },
            create: {
              storeId: store.id,
              productId,
              title: variant.title,
              sku: variant.sku,
              priceAmount: variant.priceAmount,
              compareAtAmount: variant.compareAtAmount ?? null,
              trackStock: variant.trackStock ?? true,
              status: variant.status ?? 'ACTIVE',
            },
            update: {},
            select: { id: true, productId: true },
          });
          if (row.productId !== productId) {
            throw new Error(
              `SKU ${variant.sku} already belongs to a different product in ${storeSlug}.`,
            );
          }
          variantId = row.id;
        } catch (error) {
          throw new Error(
            `Demo catalog seed failed creating variant ${storeSlug}/${variant.sku}.`,
            {
              cause: error,
            },
          );
        }

        try {
          await db.inventoryLevel.upsert({
            where: { storeId_variantId: { storeId: store.id, variantId } },
            create: {
              storeId: store.id,
              variantId,
              quantityOnHand: variant.quantityOnHand ?? 8,
              allowBackorder: variant.allowBackorder ?? false,
              lowStockThreshold: variant.lowStockThreshold ?? 2,
            },
            update: {},
          });
        } catch (error) {
          throw new Error(
            `Demo catalog seed failed creating inventory for ${storeSlug}/${variant.sku}.`,
            { cause: error },
          );
        }
      }

      for (let position = 0; position < (product.imageCount ?? 1); position += 1) {
        const url = demoImageUrl(`${storeSlug}-${product.slug}-${position + 1}`);
        const existing = await db.productImage.findFirst({
          where: { productId, url },
          select: { id: true },
        });
        if (existing) continue;
        try {
          await db.productImage.create({
            data: {
              storeId: store.id,
              productId,
              url,
              altText: `${product.title} product image ${position + 1}`,
              position,
            },
          });
        } catch (error) {
          throw new Error(
            `Demo catalog seed failed creating image ${position + 1} for ${storeSlug}/${product.slug}.`,
            { cause: error },
          );
        }
      }
    }

    const [categories, products, variants, images] = await Promise.all([
      db.category.count(),
      db.product.groupBy({ by: ['status'], _count: { _all: true } }),
      db.variant.count(),
      db.productImage.count(),
    ]);
    summaries.push({
      storeSlug,
      categories,
      products: {
        draft: products.find((entry) => entry.status === 'DRAFT')?._count._all ?? 0,
        active: products.find((entry) => entry.status === 'ACTIVE')?._count._all ?? 0,
        archived: products.find((entry) => entry.status === 'ARCHIVED')?._count._all ?? 0,
      },
      variants,
      images,
    });
  }
  return summaries;
}

async function seedDemoIdentities(prisma: PrismaClient): Promise<DemoIdentitySeedResult[]> {
  const passwordService = new PasswordService();
  let passwordHash: string | undefined;
  const getPasswordHash = async () => {
    passwordHash ??= await passwordService.hash(DEMO_ACCOUNT_PASSWORD);
    return passwordHash;
  };
  const storeIds = new Map<string, string>();
  for (const slug of ['store-a', 'store-b']) {
    const store = await prisma.store.findUnique({ where: { slug }, select: { id: true } });
    if (!store) throw new Error('Demo store creation did not return a store.');
    storeIds.set(slug, store.id);
  }

  const definitions = [
    {
      email: 'platform@example.test',
      name: 'Demo Platform Admin',
      platform: true,
      memberships: [],
    },
    {
      email: 'owner-a@example.test',
      name: 'Demo Store A Owner',
      platform: false,
      memberships: [['store-a', 'OWNER']],
    },
    {
      email: 'staff-a@example.test',
      name: 'Demo Store A Staff',
      platform: false,
      memberships: [['store-a', 'STAFF']],
    },
    {
      email: 'owner-b@example.test',
      name: 'Demo Store B Owner',
      platform: false,
      memberships: [['store-b', 'OWNER']],
    },
    {
      email: 'multi@example.test',
      name: 'Demo Multi Store User',
      platform: false,
      memberships: [
        ['store-a', 'ADMIN'],
        ['store-b', 'STAFF'],
      ],
    },
  ] as const;
  const summaries: DemoIdentitySeedResult[] = [];

  for (const definition of definitions) {
    const existing = await prisma.user.findUnique({
      where: { email: definition.email },
      select: { id: true },
    });
    const user =
      existing ??
      (await prisma.user.create({
        data: {
          email: definition.email,
          passwordHash: await getPasswordHash(),
          name: definition.name,
          isPlatformAdmin: definition.platform,
        },
        select: { id: true },
      }));
    const stores: string[] = [];
    const roles: string[] = [];
    for (const [slug, role] of definition.memberships) {
      const storeId = storeIds.get(slug);
      if (!storeId) throw new Error('Demo membership store was not found.');
      await prisma.membership.upsert({
        where: { userId_storeId: { userId: user.id, storeId } },
        create: { userId: user.id, storeId, role },
        update: {},
      });
      stores.push(slug);
      roles.push(`${slug}:${role}`);
    }
    summaries.push({
      email: definition.email,
      roles: definition.platform ? 'PLATFORM_ADMIN' : roles.join(', '),
      stores: stores.length ? stores.join(', ') : 'platform',
      status: existing ? 'already existed' : 'created',
    });
  }

  for (const [slug, name] of [
    ['store-a', 'Demo Customer A'],
    ['store-b', 'Demo Customer B'],
  ] as const) {
    const storeId = storeIds.get(slug);
    if (!storeId) throw new Error('Demo customer store was not found.');
    const existing = await prisma.customer.findUnique({
      where: { storeId_email: { storeId, email: 'customer@example.test' } },
      select: { id: true },
    });
    if (!existing) {
      await prisma.customer.create({
        data: {
          storeId,
          email: 'customer@example.test',
          passwordHash: await getPasswordHash(),
          name,
        },
      });
    }
    summaries.push({
      email: 'customer@example.test',
      roles: 'CUSTOMER',
      stores: slug,
      status: existing ? 'already existed' : 'created',
    });
  }
  return summaries;
}

async function runSeedCommand(): Promise<void> {
  loadEnvironmentFile({
    path: resolve(dirname(fileURLToPath(import.meta.url)), '../../../../.env'),
    override: false,
    quiet: true,
  });
  const environment = validateEnvironment(process.env);
  assertDemoSeedEnvironment(environment.NODE_ENV, environment.DATABASE_URL);

  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: environment.DATABASE_URL }),
  });

  try {
    const results = await seedDemoStores(prisma);
    console.log('Store slug | Domain | Key prefix | Status');
    for (const result of results.stores) {
      console.log(`${result.slug} | ${result.host} | ${result.keyPrefix} | ${result.status}`);
    }
    console.log('Email | Roles | Stores | Status');
    for (const identity of results.identities) {
      console.log(
        `${identity.email} | ${identity.roles} | ${identity.stores} | ${identity.status}`,
      );
    }
    console.log('Catalog summary');
    console.log('Store | Categories | Draft | Active | Archived | Variants | Images');
    for (const catalog of results.catalogs) {
      console.log(
        `${catalog.storeSlug} | ${catalog.categories} | ${catalog.products.draft} | ${catalog.products.active} | ${catalog.products.archived} | ${catalog.variants} | ${catalog.images}`,
      );
    }
  } finally {
    await prisma.$disconnect();
  }
}

const invokedFile = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : undefined;
if (invokedFile === import.meta.url) {
  runSeedCommand().catch((error: unknown) => {
    if (error instanceof SeedSafetyError) {
      console.error(error.message);
    } else if (error instanceof Error) {
      console.error(error.message);
    } else {
      console.error(
        'Demo seed failed. Check the local database and validated environment configuration.',
      );
    }
    process.exitCode = 1;
  });
}
