import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { AccessTokenService } from '../../src/common/auth/access-token.service.js';
import { StaffSessionService } from '../../src/common/auth/staff-session.service.js';
import { PrismaService } from '../../src/infra/database/prisma.service.js';
import { createRefreshToken } from '../../src/common/auth/refresh-token.js';
import { generateStoreKey } from '../../src/modules/stores/store-key.js';
import { cleanupStoresById } from '../support/store-fixtures.js';
import type { KeyKind, TokenKind } from './auth-expectations.js';

interface MatrixStore {
  id: string;
  key: string;
  keyId: string;
}
export interface MatrixFixtures {
  tokens: Record<TokenKind, string | null>;
  storeBStaffToken: string;
  keys: Record<KeyKind, string | null>;
  ids: {
    stores: string[];
    customers: string[];
    users: string[];
    staffOwner: string;
    platformNull: string;
    platformStoreA: string;
  };
  freshStaffToken(role: 'OWNER' | 'ADMIN' | 'STAFF'): Promise<string>;
  freshCustomerToken(store: 'A' | 'B'): Promise<string>;
  freshCustomerPrincipal(store: 'A' | 'B'): Promise<{ customerId: string; token: string }>;
  createCatalogFixture(
    store: 'A' | 'B',
    route: string,
  ): Promise<{
    categoryId: string;
    productId: string;
    variantId: string;
    imageId: string;
    cleanup(): Promise<void>;
  }>;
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
      data: {
        orderCounter: { create: {} },
        slug,
        name: slug,
        currency: 'NPR',
        timezone: 'Asia/Kathmandu',
      },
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
    membershipStore?: MatrixStore,
    role: 'OWNER' | 'ADMIN' | 'STAFF' = 'OWNER',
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
    if (membershipStore)
      await prisma.membership.create({
        data: { userId: user.id, storeId: membershipStore.id, role },
      });
    const pair = await staffSessions.create(user.id, activeStoreId);
    return { userId: user.id, accessToken: pair.accessToken };
  };
  const staffOwnerA = await createStaff(false, storeA.id, storeA);
  const staffOwnerB = await createStaff(false, storeB.id, storeB);
  const platformNull = await createStaff(true, null);
  const platformStoreA = await createStaff(true, storeA.id);

  const createCatalogFixture = async (storeLabel: 'A' | 'B', route: string) => {
    const store = storeLabel === 'A' ? storeA : storeB;
    const catalogMarker = randomUUID().replaceAll('-', '');
    const productStatus =
      route === 'phase8e-active' || route.endsWith('/unpublish')
        ? 'ACTIVE'
        : route.endsWith('/unarchive')
          ? 'ARCHIVED'
          : 'DRAFT';
    const archivedAt = productStatus === 'ARCHIVED' ? new Date() : null;
    let categoryId: string | undefined;
    let productId: string | undefined;
    let variantId: string | undefined;
    let imageId: string | undefined;
    const cleanup = async () => {
      if (productId) {
        await prisma.productImage.deleteMany({ where: { storeId: store.id, productId } });
      }
      if (variantId) {
        await prisma.inventoryLevel.deleteMany({ where: { storeId: store.id, variantId } });
        await prisma.variantOptionValue.deleteMany({ where: { storeId: store.id, variantId } });
        await prisma.variant.deleteMany({ where: { storeId: store.id, id: variantId } });
      }
      if (productId) {
        await prisma.variantOptionValue.deleteMany({ where: { storeId: store.id, productId } });
        await prisma.productOptionValue.deleteMany({ where: { storeId: store.id, productId } });
        await prisma.productOption.deleteMany({ where: { storeId: store.id, productId } });
        await prisma.productSlug.deleteMany({ where: { storeId: store.id, productId } });
        await prisma.product.deleteMany({ where: { storeId: store.id, id: productId } });
      }
      if (categoryId)
        await prisma.category.deleteMany({ where: { storeId: store.id, id: categoryId } });
    };
    try {
      const category = await prisma.category.create({
        data: {
          storeId: store.id,
          name: `Matrix ${catalogMarker}`,
          slug: `matrix-${catalogMarker}`,
        },
        select: { id: true },
      });
      categoryId = category.id;
      const product = await prisma.product.create({
        data: {
          storeId: store.id,
          title: `Matrix ${catalogMarker}`,
          slug: `matrix-${catalogMarker}`,
          description: 'Matrix fixture',
          status: productStatus,
          archivedAt,
        },
        select: { id: true },
      });
      productId = product.id;
      const variant = await prisma.variant.create({
        data: {
          storeId: store.id,
          productId,
          title: 'Default',
          sku: `matrix-${catalogMarker}`,
          priceAmount: 1000,
        },
        select: { id: true },
      });
      variantId = variant.id;
      await prisma.inventoryLevel.create({
        data: { storeId: store.id, variantId, quantityOnHand: 1 },
      });
      const image = await prisma.productImage.create({
        data: {
          storeId: store.id,
          productId,
          url: `https://matrix-fixtures.example.test/${catalogMarker}`,
          altText: 'Matrix fixture',
        },
        select: { id: true },
      });
      imageId = image.id;
      return { categoryId, productId, variantId, imageId, cleanup };
    } catch (error) {
      await cleanup();
      throw error;
    }
  };

  return {
    tokens: {
      none: null,
      customerA: customerA.token,
      customerB: customerB.token,
      staffOwnerA: staffOwnerA.accessToken,
      platformNull: platformNull.accessToken,
      platformStoreA: platformStoreA.accessToken,
    },
    storeBStaffToken: staffOwnerB.accessToken,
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
    freshStaffToken: async (role) =>
      (await createStaff(false, storeA.id, storeA, role)).accessToken,
    freshCustomerToken,
    freshCustomerPrincipal,
    createCatalogFixture,
    async cleanup() {
      await prisma.customerSession.deleteMany({ where: { customerId: { in: customers } } });
      await prisma.staffSession.deleteMany({ where: { userId: { in: users } } });
      await prisma.membership.deleteMany({ where: { userId: { in: users } } });
      await prisma.user.deleteMany({ where: { id: { in: users } } });
      // Shared cleanup removes customer-bound carts before deleting their customers.
      const storeIds = stores.map(({ id }) => id);
      await cleanupStoresById(prisma, storeIds);
    },
  };
}
