import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { PrismaService } from '../src/infra/database/prisma.service.js';
import { closeTestApp, createTestApp } from './support/create-test-app.js';

describe('tenancy database constraints', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => closeTestApp(app));

  async function cleanStores(slugs: readonly string[]): Promise<void> {
    const stores = await prisma.store.findMany({
      where: { slug: { in: [...slugs] } },
      select: { id: true },
    });
    const storeIds = stores.map((store) => store.id);
    await prisma.$transaction([
      prisma.storeApiKey.deleteMany({ where: { storeId: { in: storeIds } } }),
      prisma.storeSettings.deleteMany({ where: { storeId: { in: storeIds } } }),
      prisma.storeDomain.deleteMany({ where: { storeId: { in: storeIds } } }),
      prisma.store.deleteMany({ where: { slug: { in: [...slugs] } } }),
    ]);
  }

  async function createStore(slug: string, currency = 'NPR') {
    return prisma.store.create({ data: { slug, name: slug, currency } });
  }

  it.each(['Uppercase', 'ab', '-leading-hyphen'])(
    'rejects invalid store slug %s',
    async (slugPart) => {
      const slug = slugPart === 'Uppercase' ? 'Invalid-Store' : slugPart;
      try {
        await expect(createStore(slug, 'NPR')).rejects.toThrow();
      } finally {
        await cleanStores([slug]);
      }
    },
  );

  it.each(['npr', 'NP'])('rejects invalid currency %s', async (currency) => {
    const slug = `constraint-currency-${randomUUID()}`;
    try {
      await expect(createStore(slug, currency)).rejects.toThrow();
    } finally {
      await cleanStores([slug]);
    }
  });

  it.each(['Store-A.localhost', 'store-a.localhost:4000'])(
    'rejects invalid domain host %s',
    async (host) => {
      const slug = `constraint-host-${randomUUID()}`;
      try {
        const store = await createStore(slug);
        await expect(
          prisma.storeDomain.create({ data: { storeId: store.id, host } }),
        ).rejects.toThrow();
      } finally {
        await cleanStores([slug]);
      }
    },
  );

  it('rejects a host duplicated across stores', async () => {
    const firstSlug = `constraint-domain-a-${randomUUID()}`;
    const secondSlug = `constraint-domain-b-${randomUUID()}`;
    try {
      const firstStore = await createStore(firstSlug);
      const secondStore = await createStore(secondSlug);
      const host = `duplicate-${randomUUID()}.localhost`;
      await prisma.storeDomain.create({ data: { storeId: firstStore.id, host } });
      await expect(
        prisma.storeDomain.create({ data: { storeId: secondStore.id, host } }),
      ).rejects.toThrow();
    } finally {
      await cleanStores([firstSlug, secondSlug]);
    }
  });

  it('allows only one primary domain per store', async () => {
    const slug = `constraint-primary-${randomUUID()}`;
    try {
      const store = await createStore(slug);
      await prisma.storeDomain.create({
        data: { storeId: store.id, host: `primary-a-${randomUUID()}.localhost`, isPrimary: true },
      });
      await expect(
        prisma.storeDomain.create({
          data: { storeId: store.id, host: `primary-b-${randomUUID()}.localhost`, isPrimary: true },
        }),
      ).rejects.toThrow();
    } finally {
      await cleanStores([slug]);
    }
  });

  it('allows only one settings row per store', async () => {
    const slug = `constraint-settings-${randomUUID()}`;
    try {
      const store = await createStore(slug);
      await prisma.storeSettings.create({ data: { storeId: store.id } });
      await expect(prisma.storeSettings.create({ data: { storeId: store.id } })).rejects.toThrow();
    } finally {
      await cleanStores([slug]);
    }
  });

  it('rejects a key hash duplicated across stores', async () => {
    const firstSlug = `constraint-key-a-${randomUUID()}`;
    const secondSlug = `constraint-key-b-${randomUUID()}`;
    try {
      const firstStore = await createStore(firstSlug);
      const secondStore = await createStore(secondSlug);
      const keyHash = 'a'.repeat(64);
      await prisma.storeApiKey.create({
        data: { storeId: firstStore.id, name: 'constraint', keyPrefix: 'pk_testkey', keyHash },
      });
      await expect(
        prisma.storeApiKey.create({
          data: { storeId: secondStore.id, name: 'constraint', keyPrefix: 'pk_testkey', keyHash },
        }),
      ).rejects.toThrow();
    } finally {
      await cleanStores([firstSlug, secondSlug]);
    }
  });

  it('rejects malformed key hashes', async () => {
    const slug = `constraint-malformed-key-${randomUUID()}`;
    try {
      const store = await createStore(slug);
      await expect(
        prisma.storeApiKey.create({
          data: {
            storeId: store.id,
            name: 'constraint',
            keyPrefix: 'pk_testkey',
            keyHash: 'not-a-hash',
          },
        }),
      ).rejects.toThrow();
    } finally {
      await cleanStores([slug]);
    }
  });

  it('restricts deleting stores that still have domains', async () => {
    const slug = `constraint-restrict-${randomUUID()}`;
    try {
      const store = await createStore(slug);
      await prisma.storeDomain.create({
        data: { storeId: store.id, host: `restrict-${randomUUID()}.localhost` },
      });
      await expect(prisma.store.delete({ where: { id: store.id } })).rejects.toThrow();
    } finally {
      await cleanStores([slug]);
    }
  });
});
