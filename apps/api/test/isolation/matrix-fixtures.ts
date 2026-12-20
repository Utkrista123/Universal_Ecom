import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { AccessTokenService } from '../../src/common/auth/access-token.service.js';
import { StaffSessionService } from '../../src/common/auth/staff-session.service.js';
import { PrismaService } from '../../src/infra/database/prisma.service.js';
import { createRefreshToken } from '../../src/common/auth/refresh-token.js';
import { generateStoreKey } from '../../src/modules/stores/store-key.js';
import type { KeyKind, TokenKind } from './auth-expectations.js';

interface MatrixStore {
  id: string;
  key: string;
  keyId: string;
}
export interface MatrixFixtures {
  tokens: Record<TokenKind, string | null>;
  keys: Record<KeyKind, string | null>;
  ids: {
    stores: string[];
    customers: string[];
    users: string[];
    staffOwner: string;
    platformNull: string;
    platformStoreA: string;
  };
  freshCustomerToken(store: 'A' | 'B'): Promise<string>;
  freshCustomerPrincipal(store: 'A' | 'B'): Promise<{ customerId: string; token: string }>;
  cleanup(): Promise<void>;
}

export async function buildMatrixFixtures(app: INestApplication): Promise<MatrixFixtures> {
  const prisma = app.get(PrismaService);
  const tokenService = app.get(AccessTokenService);
  const { AppConfigService } = await import('../../src/config/config.service.js');
  const config = app.get(AppConfigService);
  const staffSessions = app.get(StaffSessionService);
  const marker = randomUUID().replaceAll('-', '').slice(0, 16);
  const stores: MatrixStore[] = [];
  const customers: string[] = [];
  const users: string[] = [];
  const createStore = async (label: string): Promise<MatrixStore> => {
    const generated = generateStoreKey();
    const slug = `matrix-${marker}-${label}`;
    const row = await prisma.store.create({
      data: { slug, name: slug, currency: 'NPR', timezone: 'Asia/Kathmandu' },
      select: { id: true },
    });
    const key = await prisma.storeApiKey.create({
      data: {
        storeId: row.id,
        name: `matrix-${marker}-${label}`,
        keyPrefix: generated.prefix,
        keyHash: generated.hash,
      },
      select: { id: true },
    });
    await prisma.storeDomain.create({
      data: { storeId: row.id, host: `${slug}.localhost`, isPrimary: true },
    });
    await prisma.storeSettings.create({ data: { storeId: row.id } });
    const result = { id: row.id, keyId: key.id, key: generated.key };
    stores.push(result);
    return result;
  };

  const storeA = await createStore('a');
  const storeB = await createStore('b');
  const revokedGenerated = generateStoreKey();
  await prisma.storeApiKey.create({
    data: {
      storeId: storeA.id,
      name: `matrix-${marker}-revoked`,
      keyPrefix: revokedGenerated.prefix,
      keyHash: revokedGenerated.hash,
      revokedAt: new Date(),
    },
    select: { id: true },
  });
  const createCustomer = async (store: MatrixStore, label: string) => {
    const customer = await prisma.customer.create({
      data: {
        storeId: store.id,
        email: `${label}-${marker}@example.test`,
        name: `Matrix ${label}`,
        passwordHash: 'test-only-hash',
        status: 'ACTIVE',
      },
      select: { id: true },
    });
    customers.push(customer.id);
    const sessionId = randomUUID();
    const familyId = randomUUID();
    const refresh = createRefreshToken(config.settings.REFRESH_TOKEN_PEPPER);
    await prisma.customerSession.create({
      data: {
        id: sessionId,
        storeId: store.id,
        customerId: customer.id,
        familyId,
        tokenHash: refresh.hash,
        expiresAt: new Date(Date.now() + config.settings.REFRESH_TOKEN_TTL_DAYS * 86_400_000),
        revokedAt: null,
      },
    });
    const signed = await tokenService.signCustomerAccessToken({
      customerId: customer.id,
      sessionId,
      storeId: store.id,
    });
    return { id: customer.id, token: signed.token };
  };
  const [customerA, customerB] = await Promise.all([
    createCustomer(storeA, 'a'),
    createCustomer(storeB, 'b'),
  ]);
  const freshCustomerToken = async (store: 'A' | 'B') => {
    const chosenStore = store === 'A' ? storeA : storeB;
    const customerId = store === 'A' ? customerA.id : customerB.id;
    const sessionId = randomUUID();
    const refresh = createRefreshToken(config.settings.REFRESH_TOKEN_PEPPER);
    await prisma.customerSession.create({
      data: {
        id: sessionId,
        storeId: chosenStore.id,
        customerId,
        familyId: randomUUID(),
        tokenHash: refresh.hash,
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    return (
      await tokenService.signCustomerAccessToken({ customerId, sessionId, storeId: chosenStore.id })
    ).token;
  };
  const freshCustomerPrincipal = async (store: 'A' | 'B') => {
    const chosenStore = store === 'A' ? storeA : storeB;
    const customer = await prisma.customer.create({
      data: {
        storeId: chosenStore.id,
        email: `${store.toLowerCase()}-cell-${randomUUID()}@example.test`,
        name: `Matrix cell ${store}`,
        passwordHash: 'test-only-hash',
        status: 'ACTIVE',
      },
      select: { id: true },
    });
    customers.push(customer.id);
    const sessionId = randomUUID();
    const refresh = createRefreshToken(config.settings.REFRESH_TOKEN_PEPPER);
    await prisma.customerSession.create({
      data: {
        id: sessionId,
        storeId: chosenStore.id,
        customerId: customer.id,
        familyId: randomUUID(),
        tokenHash: refresh.hash,
        expiresAt: new Date(Date.now() + config.settings.REFRESH_TOKEN_TTL_DAYS * 86_400_000),
        revokedAt: null,
      },
    });
    const signed = await tokenService.signCustomerAccessToken({
      customerId: customer.id,
      sessionId,
      storeId: chosenStore.id,
    });
    return { customerId: customer.id, token: signed.token };
  };
  const createStaff = async (
    isPlatform: boolean,
    activeStoreId: string | null,
    withOwnerMembership: boolean,
  ) => {
    const user = await prisma.user.create({
      data: {
        email: `${isPlatform ? 'platform' : 'owner'}-${marker}-${users.length}@example.test`,
        passwordHash: 'test-only-hash',
        name: 'Matrix staff',
        isPlatformAdmin: isPlatform,
      },
      select: { id: true },
    });
    users.push(user.id);
    if (withOwnerMembership)
      await prisma.membership.create({
        data: { userId: user.id, storeId: storeA.id, role: 'OWNER' },
      });
    const pair = await staffSessions.create(user.id, activeStoreId);
    return { userId: user.id, accessToken: pair.accessToken };
  };
  const staffOwnerA = await createStaff(false, storeA.id, true);
  const platformNull = await createStaff(true, null, false);
  const platformStoreA = await createStaff(true, storeA.id, false);

  return {
    tokens: {
      none: null,
      customerA: customerA.token,
      customerB: customerB.token,
      staffOwnerA: staffOwnerA.accessToken,
      platformNull: platformNull.accessToken,
      platformStoreA: platformStoreA.accessToken,
    },
    keys: {
      none: null,
      own: storeA.key,
      other: storeB.key,
      malformed: 'not-a-valid-store-key',
      revoked: revokedGenerated.key,
    },
    ids: {
      stores: stores.map(({ id }) => id),
      customers: [customerA.id, customerB.id],
      users: [...users],
      staffOwner: staffOwnerA.userId,
      platformNull: platformNull.userId,
      platformStoreA: platformStoreA.userId,
    },
    freshCustomerToken,
    freshCustomerPrincipal,
    async cleanup() {
      await prisma.customerSession.deleteMany({ where: { customerId: { in: customers } } });
      await prisma.staffSession.deleteMany({ where: { userId: { in: users } } });
      await prisma.membership.deleteMany({ where: { userId: { in: users } } });
      await prisma.user.deleteMany({ where: { id: { in: users } } });
      await prisma.customer.deleteMany({ where: { id: { in: customers } } });
      const storeIds = stores.map(({ id }) => id);
      await prisma.storeApiKey.deleteMany({ where: { storeId: { in: storeIds } } });
      await prisma.storeSettings.deleteMany({ where: { storeId: { in: storeIds } } });
      await prisma.storeDomain.deleteMany({ where: { storeId: { in: storeIds } } });
      await prisma.store.deleteMany({ where: { id: { in: storeIds } } });
    },
  };
}
