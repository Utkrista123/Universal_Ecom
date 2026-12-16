import { PrismaPg } from '@prisma/adapter-pg';
import { config as loadEnvironmentFile } from 'dotenv';
import { PrismaClient } from '../generated/prisma/client.js';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import process from 'node:process';
import { validateEnvironment } from '../config/env.schema.js';
import { hashStoreKey, isWellFormedStoreKey } from '../modules/stores/store-key.js';
import { assertDemoSeedEnvironment, SeedSafetyError } from './seed-safety.js';

export const DEMO_STORE_KEYS = {
  'store-a': `pk_demo_store_a_${'0'.repeat(24)}`,
  'store-b': `pk_demo_store_b_${'0'.repeat(24)}`,
} as const;

const demoStores = [
  {
    slug: 'store-a',
    name: 'Store A',
    host: 'store-a.localhost',
    primaryColor: '#3157A4',
    contactEmail: 'hello@store-a.example',
    key: DEMO_STORE_KEYS['store-a'],
  },
  {
    slug: 'store-b',
    name: 'Store B',
    host: 'store-b.localhost',
    primaryColor: '#9B3D6B',
    contactEmail: 'hello@store-b.example',
    key: DEMO_STORE_KEYS['store-b'],
  },
] as const;

export interface DemoStoreSeedResult {
  slug: string;
  host: string;
  keyPrefix: string;
  status: 'created' | 'already existed';
}

export async function seedDemoStores(prisma: PrismaClient): Promise<DemoStoreSeedResult[]> {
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
      await transaction.storeSettings.upsert({
        where: { storeId: store.id },
        create: {
          storeId: store.id,
          contactEmail: demoStore.contactEmail,
          primaryColor: demoStore.primaryColor,
        },
        update: {},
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

  return results;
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
    for (const result of results) {
      console.log(`${result.slug} | ${result.host} | ${result.keyPrefix} | ${result.status}`);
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
    } else {
      console.error(
        'Demo seed failed. Check the local database and validated environment configuration.',
      );
    }
    process.exitCode = 1;
  });
}
