import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { PrismaService } from '../../src/infra/database/prisma.service.js';
import { PasswordService } from '../../src/common/auth/password.service.js';
import { AccessTokenService } from '../../src/common/auth/access-token.service.js';
import { createRefreshToken } from '../../src/common/auth/refresh-token.js';
import { AppConfigService } from '../../src/config/config.service.js';
import {
  cleanupTestStoreFixtures,
  createTestStoreFixture,
  type TestStoreFixture,
} from './store-fixtures.js';

export const CUSTOMER_ROUTE_PASSWORD = 'Isolation-Customer-Password-927!';

export interface CustomerRouteStore extends TestStoreFixture {
  customerId: string;
  email: string;
  name: string;
  accessToken: string;
  refreshToken: string;
  sessionId: string;
  familyId: string;
}

export interface CustomerRouteSetup {
  storeA: CustomerRouteStore;
  storeB: CustomerRouteStore;
  markersA: string[];
  markersB: string[];
}

let passwordHashPromise: Promise<string> | undefined;

export async function createCustomerRouteSetup(
  app: INestApplication,
  prisma: PrismaService,
): Promise<CustomerRouteSetup> {
  const stores: TestStoreFixture[] = [];
  try {
    stores.push(await createTestStoreFixture(prisma));
    stores.push(await createTestStoreFixture(prisma));
    const [storeA, storeB] = stores;
    if (!storeA || !storeB) throw new Error('Expected two customer route stores.');

    passwordHashPromise ??= app.get(PasswordService).hash(CUSTOMER_ROUTE_PASSWORD);
    const passwordHash = await passwordHashPromise;
    const tokenService = app.get(AccessTokenService);
    const config = app.get(AppConfigService).settings;
    const createCustomer = async (store: TestStoreFixture, label: 'A' | 'B') => {
      const marker = randomBytes(6).toString('hex');
      const email = `${label.toLowerCase()}-${marker}@marker.test`;
      const name = `Marker-${label}-${marker}`;
      const customer = await prisma.customer.create({
        data: { storeId: store.id, email, name, passwordHash },
        select: { id: true },
      });
      const sessionId = randomUUID();
      const familyId = randomUUID();
      const refresh = createRefreshToken(config.REFRESH_TOKEN_PEPPER);
      const expiresAt = new Date(Date.now() + config.REFRESH_TOKEN_TTL_DAYS * 86_400_000);
      await prisma.customerSession.create({
        data: {
          id: sessionId,
          storeId: store.id,
          customerId: customer.id,
          familyId,
          tokenHash: refresh.hash,
          expiresAt,
        },
      });
      const access = await tokenService.signCustomerAccessToken({
        customerId: customer.id,
        sessionId,
        storeId: store.id,
      });
      return {
        ...store,
        customerId: customer.id,
        email,
        name,
        accessToken: access.token,
        refreshToken: refresh.token,
        sessionId,
        familyId,
      } satisfies CustomerRouteStore;
    };

    const [customerA, customerB] = await Promise.all([
      createCustomer(storeA, 'A'),
      createCustomer(storeB, 'B'),
    ]);
    return {
      storeA: customerA,
      storeB: customerB,
      markersA: [
        storeA.id,
        storeA.slug,
        storeA.host,
        storeA.key,
        customerA.customerId,
        customerA.email,
        customerA.name,
      ],
      markersB: [
        storeB.id,
        storeB.slug,
        storeB.host,
        storeB.key,
        customerB.customerId,
        customerB.email,
        customerB.name,
      ],
    };
  } catch (error) {
    const ids = stores.map(({ id }) => id);
    if (ids.length > 0) {
      await prisma.customerSession.deleteMany({ where: { storeId: { in: ids } } });
      await prisma.customer.deleteMany({ where: { storeId: { in: ids } } });
    }
    await cleanupTestStoreFixtures(prisma, stores);
    throw error;
  }
}

export async function cleanupCustomerRouteSetup(
  prisma: PrismaService,
  setup: CustomerRouteSetup,
): Promise<void> {
  const stores = [setup.storeA, setup.storeB];
  const ids = stores.map(({ id }) => id);
  await prisma.customerSession.deleteMany({ where: { storeId: { in: ids } } });
  await prisma.customer.deleteMany({ where: { storeId: { in: ids } } });
  await cleanupTestStoreFixtures(prisma, stores);
}

export async function snapshotStoreCustomers(prisma: PrismaService, storeId: string) {
  const customers = await prisma.customer.findMany({
    where: { storeId },
    select: {
      id: true,
      email: true,
      name: true,
      phone: true,
      status: true,
      failedLoginCount: true,
      lockedUntil: true,
      passwordHash: true,
      lastLoginAt: true,
      updatedAt: true,
    },
    orderBy: { id: 'asc' },
  });
  const sessions = await prisma.customerSession.findMany({
    where: { storeId },
    select: { id: true, usedAt: true, revokedAt: true, expiresAt: true },
    orderBy: { id: 'asc' },
  });
  return JSON.parse(JSON.stringify({ customers, sessions })) as unknown;
}
