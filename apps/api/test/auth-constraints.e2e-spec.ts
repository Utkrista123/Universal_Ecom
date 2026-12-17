import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { PrismaService } from '../src/infra/database/prisma.service.js';
import { closeTestApp, createTestApp } from './support/create-test-app.js';

interface AuthFixture {
  storeId: string;
  userId: string;
  userEmail: string;
}

const unique = () => randomUUID().replaceAll('-', '');
const validHash = () => randomBytes(32).toString('hex');

describe('identity database constraints', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
  });
  afterAll(async () => closeTestApp(app));

  async function createFixture(): Promise<AuthFixture> {
    const suffix = unique();
    const store = await prisma.store.create({
      data: { slug: `auth-${suffix}`, name: `Auth ${suffix}`, currency: 'NPR' },
      select: { id: true },
    });
    const userEmail = `user-${suffix}@example.test`;
    try {
      const user = await prisma.user.create({
        data: { email: userEmail, passwordHash: 'test-only-hash', name: 'Auth test user' },
        select: { id: true },
      });
      return { storeId: store.id, userId: user.id, userEmail };
    } catch (error) {
      await prisma.store.deleteMany({ where: { id: store.id } });
      throw error;
    }
  }

  async function cleanup(fixture: AuthFixture): Promise<void> {
    await prisma.customerSession.deleteMany({ where: { storeId: fixture.storeId } });
    await prisma.customer.deleteMany({ where: { storeId: fixture.storeId } });
    await prisma.staffSession.deleteMany({ where: { userId: fixture.userId } });
    await prisma.membership.deleteMany({
      where: { OR: [{ userId: fixture.userId }, { storeId: fixture.storeId }] },
    });
    await prisma.user.deleteMany({ where: { id: fixture.userId } });
    await prisma.storeApiKey.deleteMany({ where: { storeId: fixture.storeId } });
    await prisma.storeSettings.deleteMany({ where: { storeId: fixture.storeId } });
    await prisma.storeDomain.deleteMany({ where: { storeId: fixture.storeId } });
    await prisma.store.deleteMany({ where: { id: fixture.storeId } });
  }

  async function createCustomer(fixture: AuthFixture, email = `customer-${unique()}@example.test`) {
    const customer = await prisma.customer.create({
      data: { storeId: fixture.storeId, email, passwordHash: 'test-only-hash', name: 'Customer' },
      select: { id: true },
    });
    return customer;
  }

  async function createMembership(fixture: AuthFixture) {
    return prisma.membership.create({
      data: { userId: fixture.userId, storeId: fixture.storeId, role: 'STAFF' },
    });
  }

  async function createCustomerSession(
    fixture: AuthFixture,
    customerId: string,
    tokenHash = validHash(),
  ) {
    return prisma.customerSession.create({
      data: {
        storeId: fixture.storeId,
        customerId,
        familyId: randomUUID(),
        tokenHash,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
  }

  async function createStaffSession(fixture: AuthFixture, tokenHash = validHash()) {
    return prisma.staffSession.create({
      data: {
        userId: fixture.userId,
        familyId: randomUUID(),
        tokenHash,
        activeStoreId: fixture.storeId,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
  }

  it('rejects duplicate staff email and non-normalized staff emails', async () => {
    const fixture = await createFixture();
    try {
      await expect(
        prisma.user.create({
          data: { email: fixture.userEmail, passwordHash: 'test', name: 'Duplicate' },
        }),
      ).rejects.toThrow();
      for (const email of [`Upper-${unique()}@example.test`, `missing-at-${unique()}`]) {
        await expect(
          prisma.user.create({ data: { email, passwordHash: 'test', name: 'Invalid' } }),
        ).rejects.toThrow();
      }
    } finally {
      await cleanup(fixture);
    }
  });

  it('rejects duplicate membership for the same user and store', async () => {
    const fixture = await createFixture();
    try {
      await createMembership(fixture);
      await expect(createMembership(fixture)).rejects.toThrow();
    } finally {
      await cleanup(fixture);
    }
  });

  it('allows the same customer email across stores and rejects a duplicate within one store', async () => {
    const first = await createFixture();
    const second = await createFixture();
    const sharedEmail = `shared-${unique()}@example.test`;
    try {
      await createCustomer(first, sharedEmail);
      await createCustomer(second, sharedEmail);
      await expect(createCustomer(first, sharedEmail)).rejects.toThrow();
    } finally {
      await cleanup(first);
      await cleanup(second);
    }
  });

  it('rejects non-normalized customer emails', async () => {
    const fixture = await createFixture();
    try {
      for (const email of [`Upper-${unique()}@example.test`, `missing-at-${unique()}`]) {
        await expect(
          prisma.customer.create({
            data: { storeId: fixture.storeId, email, passwordHash: 'test', name: 'Invalid' },
          }),
        ).rejects.toThrow();
      }
    } finally {
      await cleanup(fixture);
    }
  });

  it('rejects a customer session whose customer belongs to another store', async () => {
    const first = await createFixture();
    const second = await createFixture();
    try {
      const customer = await createCustomer(first);
      await expect(
        prisma.customerSession.create({
          data: {
            storeId: second.storeId,
            customerId: customer.id,
            familyId: randomUUID(),
            tokenHash: validHash(),
            expiresAt: new Date(Date.now() + 60_000),
          },
        }),
      ).rejects.toThrow();
    } finally {
      await cleanup(first);
      await cleanup(second);
    }
  });

  it('rejects malformed and duplicate customer session token hashes', async () => {
    const fixture = await createFixture();
    try {
      const customer = await createCustomer(fixture);
      await expect(
        createCustomerSession(fixture, customer.id, 'not-a-64-character-hash'),
      ).rejects.toThrow();
      const hash = validHash();
      await createCustomerSession(fixture, customer.id, hash);
      await expect(createCustomerSession(fixture, customer.id, hash)).rejects.toThrow();
    } finally {
      await cleanup(fixture);
    }
  });

  it('rejects malformed and duplicate staff session token hashes', async () => {
    const fixture = await createFixture();
    try {
      await expect(createStaffSession(fixture, 'not-a-64-character-hash')).rejects.toThrow();
      const hash = validHash();
      await createStaffSession(fixture, hash);
      await expect(createStaffSession(fixture, hash)).rejects.toThrow();
    } finally {
      await cleanup(fixture);
    }
  });

  it('rejects sessions that do not expire after creation', async () => {
    const fixture = await createFixture();
    const now = new Date();
    try {
      const customer = await createCustomer(fixture);
      await expect(
        prisma.customerSession.create({
          data: {
            storeId: fixture.storeId,
            customerId: customer.id,
            familyId: randomUUID(),
            tokenHash: validHash(),
            createdAt: now,
            expiresAt: now,
          },
        }),
      ).rejects.toThrow();
      await expect(
        prisma.staffSession.create({
          data: {
            userId: fixture.userId,
            familyId: randomUUID(),
            tokenHash: validHash(),
            activeStoreId: fixture.storeId,
            createdAt: now,
            expiresAt: now,
          },
        }),
      ).rejects.toThrow();
    } finally {
      await cleanup(fixture);
    }
  });

  it('rejects negative failed login counters for staff and customers', async () => {
    const fixture = await createFixture();
    try {
      await expect(
        prisma.user.update({ where: { id: fixture.userId }, data: { failedLoginCount: -1 } }),
      ).rejects.toThrow();
      const customer = await createCustomer(fixture);
      await expect(
        prisma.customer.update({ where: { id: customer.id }, data: { failedLoginCount: -1 } }),
      ).rejects.toThrow();
    } finally {
      await cleanup(fixture);
    }
  });

  it('restricts deleting stores and users referenced by memberships and sessions', async () => {
    const fixture = await createFixture();
    try {
      await createMembership(fixture);
      await createStaffSession(fixture);
      const customer = await createCustomer(fixture);
      await createCustomerSession(fixture, customer.id);
      await expect(prisma.store.delete({ where: { id: fixture.storeId } })).rejects.toThrow();
      await expect(prisma.user.delete({ where: { id: fixture.userId } })).rejects.toThrow();
    } finally {
      await cleanup(fixture);
    }
  });

  it('restricts deleting stores, customers and users referenced by customer and staff sessions', async () => {
    const fixture = await createFixture();
    try {
      const customer = await createCustomer(fixture);
      await createCustomerSession(fixture, customer.id);
      await createStaffSession(fixture);
      await expect(prisma.store.delete({ where: { id: fixture.storeId } })).rejects.toThrow();
      await expect(prisma.customer.delete({ where: { id: customer.id } })).rejects.toThrow();
      await expect(prisma.user.delete({ where: { id: fixture.userId } })).rejects.toThrow();
    } finally {
      await cleanup(fixture);
    }
  });
});
