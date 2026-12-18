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

export interface DemoSeedResult {
  stores: DemoStoreSeedResult[];
  identities: DemoIdentitySeedResult[];
}

export async function seedDemoStores(prisma: PrismaClient): Promise<DemoSeedResult> {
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

  const identities = await seedDemoIdentities(prisma);
  return { stores: results, identities };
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
