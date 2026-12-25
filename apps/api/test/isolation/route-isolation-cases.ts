import type { NestExpressApplication } from '@nestjs/platform-express';
import request, { type Test } from 'supertest';
import type { PrismaService } from '../../src/infra/database/prisma.service.js';
import {
  cleanupStoresById,
  createTestStoreFixture,
  type TestStoreFixture,
} from '../support/store-fixtures.js';
import {
  createCustomerRouteSetup,
  snapshotStoreCustomers,
  type CustomerRouteSetup,
} from '../support/customer-route-fixtures.js';

export interface RouteIsolationSetup {
  storeA: TestStoreFixture;
  storeB: TestStoreFixture;
  markersA: string[];
  markersB: string[];
}

export interface RouteIsolationCase {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  path: string;
  auth: 'none' | 'customer' | 'optional';
  baselineStatus: number;
  description: string;
  setup(prisma: PrismaService): Promise<RouteIsolationSetup>;
  call(app: NestExpressApplication, key: string, setup?: RouteIsolationSetup): Test;
  markersNeverInOtherResponse: (setup: RouteIsolationSetup) => string[];
}

export interface CustomerRouteIsolationCase {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  path: string;
  auth: 'none' | 'customer' | 'optional';
  baselineStatus: number;
  description: string;
  setup(app: NestExpressApplication, prisma: PrismaService): Promise<CustomerRouteSetup>;
  call(
    app: NestExpressApplication,
    setup: CustomerRouteSetup,
    side: 'A' | 'B',
    bodyOverride?: Record<string, unknown>,
  ): Test;
  markersNeverInOtherResponse(setup: CustomerRouteSetup): string[];
  expectedBaselineMarker(setup: CustomerRouteSetup): string;
  snapshotB(prisma: PrismaService, setup: CustomerRouteSetup): Promise<unknown>;
  compareB(prisma: PrismaService, setup: CustomerRouteSetup, before: unknown): Promise<void>;
}

async function setupStores(prisma: PrismaService): Promise<RouteIsolationSetup> {
  const stores: TestStoreFixture[] = [];
  try {
    stores.push(await createTestStoreFixture(prisma));
    stores.push(await createTestStoreFixture(prisma));
    const [storeA, storeB] = stores;
    if (!storeA || !storeB) throw new Error('Expected two route-isolation stores.');
    const nameA = `Marker A ${storeA.slug}`;
    const nameB = `Marker B ${storeB.slug}`;
    const emailA = `a-${storeA.slug}@marker.test`;
    const emailB = `b-${storeB.slug}@marker.test`;
    await prisma.store.update({ where: { id: storeA.id }, data: { name: nameA } });
    await prisma.store.update({ where: { id: storeB.id }, data: { name: nameB } });
    await prisma.storeSettings.update({
      where: { storeId: storeA.id },
      data: { contactEmail: emailA },
    });
    await prisma.storeSettings.update({
      where: { storeId: storeB.id },
      data: { contactEmail: emailB },
    });
    const categoryNameA = `Category A ${storeA.slug}`;
    const categoryNameB = `Category B ${storeB.slug}`;
    const productTitleA = `Product A ${storeA.slug}`;
    const productTitleB = `Product B ${storeB.slug}`;
    const productSlugA = `isolation-product-${storeA.slug}`;
    const productSlugB = `isolation-product-${storeB.slug}`;
    for (const [store, categoryName, productTitle, productSlug] of [
      [storeA, categoryNameA, productTitleA, productSlugA],
      [storeB, categoryNameB, productTitleB, productSlugB],
    ] as const) {
      const category = await prisma.category.create({
        data: { storeId: store.id, name: categoryName, slug: `isolation-${store.slug}` },
        select: { id: true },
      });
      const product = await prisma.product.create({
        data: {
          storeId: store.id,
          categoryId: category.id,
          title: productTitle,
          slug: productSlug,
          status: 'ACTIVE',
        },
        select: { id: true },
      });
      const variant = await prisma.variant.create({
        data: {
          storeId: store.id,
          productId: product.id,
          title: 'Default',
          sku: `isolation-${store.slug}`,
          priceAmount: 1000,
        },
        select: { id: true },
      });
      await prisma.inventoryLevel.create({
        data: { storeId: store.id, variantId: variant.id, quantityOnHand: 1 },
      });
    }
    return {
      storeA,
      storeB,
      markersA: [
        nameA,
        emailA,
        categoryNameA,
        productTitleA,
        productSlugA,
        storeA.id,
        storeA.slug,
        storeA.host,
        storeA.key,
      ],
      markersB: [
        nameB,
        emailB,
        categoryNameB,
        productTitleB,
        productSlugB,
        storeB.id,
        storeB.slug,
        storeB.host,
        storeB.key,
      ],
    };
  } catch (error) {
    await cleanupStoresById(
      prisma,
      stores.map(({ id }) => id),
    );
    throw error;
  }
}

export const routeIsolationCases = {
  'GET /v1/store': {
    method: 'GET',
    path: '/v1/store',
    auth: 'none',
    baselineStatus: 200,
    description: 'returns the storefront profile selected by the store key',
    setup: setupStores,
    call: (app, key) => request(app.getHttpServer()).get('/v1/store').set('X-Store-Key', key),
    markersNeverInOtherResponse: ({ markersB }) => markersB,
  },
  'GET /v1/storefront/categories': {
    method: 'GET',
    path: '/v1/storefront/categories',
    auth: 'none',
    baselineStatus: 200,
    description: 'returns only the keyed store category tree',
    setup: setupStores,
    call: (app, key) =>
      request(app.getHttpServer()).get('/v1/storefront/categories').set('X-Store-Key', key),
    markersNeverInOtherResponse: ({ markersB }) => markersB,
  },
  'GET /v1/storefront/products': {
    method: 'GET',
    path: '/v1/storefront/products',
    auth: 'none',
    baselineStatus: 200,
    description: 'returns only visible products from the keyed store',
    setup: setupStores,
    call: (app, key) =>
      request(app.getHttpServer()).get('/v1/storefront/products').set('X-Store-Key', key),
    markersNeverInOtherResponse: ({ markersB }) => markersB,
  },
  'GET /v1/storefront/products/:slug': {
    method: 'GET',
    path: '/v1/storefront/products/:slug',
    auth: 'none',
    baselineStatus: 200,
    description: 'returns only the keyed store product for the requested slug',
    setup: setupStores,
    call: (app, key, setup) =>
      request(app.getHttpServer())
        .get(`/v1/storefront/products/isolation-product-${setup?.storeA.slug ?? 'missing'}`)
        .set('X-Store-Key', key),
    markersNeverInOtherResponse: ({ markersB }) => markersB,
  },
  'GET /v1/_test/storefront-profile': {
    method: 'GET',
    path: '/v1/_test/storefront-profile',
    auth: 'none',
    baselineStatus: 200,
    description: 'reads the ambient tenant storefront profile',
    setup: setupStores,
    call: (app, key) =>
      request(app.getHttpServer()).get('/v1/_test/storefront-profile').set('X-Store-Key', key),
    markersNeverInOtherResponse: ({ markersB }) => markersB,
  },
  'POST /v1/_test/storefront-write': {
    method: 'POST',
    path: '/v1/_test/storefront-write',
    auth: 'none',
    baselineStatus: 200,
    description: 'updates only the current store settings through the ambient client',
    setup: setupStores,
    call: (app, key) =>
      request(app.getHttpServer()).post('/v1/_test/storefront-write').set('X-Store-Key', key),
    markersNeverInOtherResponse: ({ markersB }) => markersB,
  },
} satisfies Record<string, RouteIsolationCase>;

function customerRequest(
  app: NestExpressApplication,
  setup: CustomerRouteSetup,
  side: 'A' | 'B',
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  auth: 'none' | 'customer',
  body?: Record<string, unknown>,
  bodyOverride?: Record<string, unknown>,
): Test {
  const store = side === 'A' ? setup.storeA : setup.storeB;
  const client = request(app.getHttpServer());
  const requestTest =
    method === 'GET'
      ? client.get(path)
      : method === 'POST'
        ? client.post(path)
        : client.patch(path);
  const test = requestTest.set('X-Store-Key', store.key);
  if (auth === 'customer') test.set('Authorization', `Bearer ${store.accessToken}`);
  if (body || bodyOverride) test.send({ ...body, ...bodyOverride });
  return test;
}

const customerSetup = (app: NestExpressApplication, prisma: PrismaService) =>
  createCustomerRouteSetup(app, prisma);
type CustomerRouteCaseDefinition = Pick<
  CustomerRouteIsolationCase,
  | 'method'
  | 'path'
  | 'auth'
  | 'baselineStatus'
  | 'description'
  | 'setup'
  | 'call'
  | 'markersNeverInOtherResponse'
  | 'expectedBaselineMarker'
>;
function customerCase(entry: CustomerRouteCaseDefinition): CustomerRouteIsolationCase {
  return {
    ...entry,
    snapshotB: (prisma, setup) => snapshotStoreCustomers(prisma, setup.storeB.id),
    compareB: async (prisma, setup, before) => {
      const after = await snapshotStoreCustomers(prisma, setup.storeB.id);
      if (JSON.stringify(after) !== JSON.stringify(before)) {
        throw new Error(`Store B customer snapshot changed for ${setup.storeB.slug}.`);
      }
    },
  };
}
export const customerRouteIsolationCases = {
  'POST /v1/customer/auth/register': customerCase({
    method: 'POST',
    path: '/v1/customer/auth/register',
    auth: 'none',
    baselineStatus: 201,
    description: 'registers a new customer in the keyed store',
    setup: customerSetup,
    call: (app, setup, side, bodyOverride) =>
      customerRequest(
        app,
        setup,
        side,
        'POST',
        '/v1/customer/auth/register',
        'none',
        {
          email: `new-${setup.storeA.slug}@marker.test`,
          password: 'New-Customer-Password-927!',
          name: `New-${setup.storeA.slug}`,
        },
        bodyOverride,
      ),
    markersNeverInOtherResponse: ({ markersB }) => markersB,
    expectedBaselineMarker: (setup) => `New-${setup.storeA.slug}`,
  }),
  'POST /v1/customer/auth/login': customerCase({
    method: 'POST',
    path: '/v1/customer/auth/login',
    auth: 'none',
    baselineStatus: 200,
    description: 'logs in the customer belonging to the keyed store',
    setup: customerSetup,
    call: (app, setup, side, bodyOverride) => {
      const store = side === 'A' ? setup.storeA : setup.storeB;
      return customerRequest(
        app,
        setup,
        side,
        'POST',
        '/v1/customer/auth/login',
        'none',
        { email: store.email, password: 'Isolation-Customer-Password-927!' },
        bodyOverride,
      );
    },
    markersNeverInOtherResponse: ({ markersB }) => markersB,
    expectedBaselineMarker: (setup) => setup.storeA.customerId,
  }),
  'POST /v1/customer/auth/refresh': customerCase({
    method: 'POST',
    path: '/v1/customer/auth/refresh',
    auth: 'none',
    baselineStatus: 200,
    description: 'rotates the keyed customer refresh session',
    setup: customerSetup,
    call: (app, setup, side, bodyOverride) =>
      customerRequest(
        app,
        setup,
        side,
        'POST',
        '/v1/customer/auth/refresh',
        'none',
        {
          refreshToken: (side === 'A' ? setup.storeA : setup.storeB).refreshToken,
        },
        bodyOverride,
      ),
    markersNeverInOtherResponse: ({ markersB }) => markersB,
    expectedBaselineMarker: (setup) => setup.storeA.customerId,
  }),
  'POST /v1/customer/auth/logout': customerCase({
    method: 'POST',
    path: '/v1/customer/auth/logout',
    auth: 'none',
    baselineStatus: 204,
    description: 'revokes only the keyed customer refresh family',
    setup: customerSetup,
    call: (app, setup, side, bodyOverride) =>
      customerRequest(
        app,
        setup,
        side,
        'POST',
        '/v1/customer/auth/logout',
        'none',
        {
          refreshToken: (side === 'A' ? setup.storeA : setup.storeB).refreshToken,
        },
        bodyOverride,
      ),
    markersNeverInOtherResponse: ({ markersB }) => markersB,
    expectedBaselineMarker: () => '',
  }),
  'POST /v1/customer/auth/logout-all': customerCase({
    method: 'POST',
    path: '/v1/customer/auth/logout-all',
    auth: 'customer',
    baselineStatus: 204,
    description: 'revokes only the authenticated customer sessions',
    setup: customerSetup,
    call: (app, setup, side, bodyOverride) =>
      customerRequest(
        app,
        setup,
        side,
        'POST',
        '/v1/customer/auth/logout-all',
        'customer',
        undefined,
        bodyOverride,
      ),
    markersNeverInOtherResponse: ({ markersB }) => markersB,
    expectedBaselineMarker: () => '',
  }),
  'POST /v1/customer/auth/change-password': customerCase({
    method: 'POST',
    path: '/v1/customer/auth/change-password',
    auth: 'customer',
    baselineStatus: 204,
    description: 'changes the authenticated customer password',
    setup: customerSetup,
    call: (app, setup, side, bodyOverride) =>
      customerRequest(
        app,
        setup,
        side,
        'POST',
        '/v1/customer/auth/change-password',
        'customer',
        {
          currentPassword: 'Isolation-Customer-Password-927!',
          newPassword: 'Changed-Customer-Password-928!',
        },
        bodyOverride,
      ),
    markersNeverInOtherResponse: ({ markersB }) => markersB,
    expectedBaselineMarker: () => '',
  }),
  'GET /v1/customer/me': customerCase({
    method: 'GET',
    path: '/v1/customer/me',
    auth: 'customer',
    baselineStatus: 200,
    description: 'reads only the authenticated customer profile',
    setup: customerSetup,
    call: (app, setup, side, bodyOverride) =>
      customerRequest(
        app,
        setup,
        side,
        'GET',
        '/v1/customer/me',
        'customer',
        undefined,
        bodyOverride,
      ),
    markersNeverInOtherResponse: ({ markersB }) => markersB,
    expectedBaselineMarker: (setup) => setup.storeA.customerId,
  }),
  'PATCH /v1/customer/me': customerCase({
    method: 'PATCH',
    path: '/v1/customer/me',
    auth: 'customer',
    baselineStatus: 200,
    description: 'updates only the authenticated customer profile',
    setup: customerSetup,
    call: (app, setup, side, bodyOverride) =>
      customerRequest(
        app,
        setup,
        side,
        'PATCH',
        '/v1/customer/me',
        'customer',
        {
          name: `Updated-${setup.storeA.slug}`,
        },
        bodyOverride,
      ),
    markersNeverInOtherResponse: ({ markersB }) => markersB,
    expectedBaselineMarker: (setup) => setup.storeA.customerId,
  }),
} satisfies Record<string, CustomerRouteIsolationCase>;

export const cartRouteIsolationCases = {
  'POST /v1/cart': { method: 'POST', auth: 'optional', baselineStatus: 201 },
  'GET /v1/cart': { method: 'GET', auth: 'optional', baselineStatus: 200 },
  'POST /v1/cart/items': { method: 'POST', auth: 'optional', baselineStatus: 200 },
  'PATCH /v1/cart/items/:itemId': { method: 'PATCH', auth: 'optional', baselineStatus: 200 },
  'DELETE /v1/cart/items/:itemId': { method: 'DELETE', auth: 'optional', baselineStatus: 200 },
} as const satisfies Record<string, Pick<RouteIsolationCase, 'method' | 'auth' | 'baselineStatus'>>;

export const orderRouteIsolationCases = {
  'GET /v1/customer/orders': { method: 'GET', auth: 'customer', baselineStatus: 200 },
  'GET /v1/customer/orders/:orderId': { method: 'GET', auth: 'customer', baselineStatus: 200 },
  'GET /v1/checkout/orders/:orderId': { method: 'GET', auth: 'none', baselineStatus: 200 },
} as const satisfies Record<string, Pick<RouteIsolationCase, 'method' | 'auth' | 'baselineStatus'>>;

export const staffOrdersRouteIsolationCases = [
  'GET /v1/staff/orders',
  'GET /v1/staff/orders/:orderId',
  'PATCH /v1/staff/orders/:orderId/fulfilment',
] as const;

export const allRouteIsolationCases = {
  ...orderRouteIsolationCases,
  'POST /v1/checkout/orders': { method: 'POST', auth: 'optional', baselineStatus: 201 },
  ...cartRouteIsolationCases,
  ...routeIsolationCases,
  ...customerRouteIsolationCases,
} as const;

// Platform routes are global administration endpoints and are isolated by the live platform guard.
export const platformRouteIsolationCases = [
  'GET /v1/platform/stores',
  'GET /v1/platform/stores/:storeId',
  'POST /v1/platform/stores',
  'PATCH /v1/platform/stores/:storeId/status',
  'POST /v1/platform/stores/:storeId/domains',
  'DELETE /v1/platform/stores/:storeId/domains/:domainId',
  'PATCH /v1/platform/stores/:storeId/domains/:domainId/primary',
  'GET /v1/platform/stores/:storeId/api-keys',
  'POST /v1/platform/stores/:storeId/api-keys',
  'DELETE /v1/platform/stores/:storeId/api-keys/:keyId',
  'GET /v1/platform/audit-logs',
] as const;

export const staffCatalogRouteIsolationCases = [
  'GET /v1/staff/catalog/categories',
  'POST /v1/staff/catalog/categories',
  'PATCH /v1/staff/catalog/categories/:categoryId',
  'PATCH /v1/staff/catalog/categories/:categoryId/parent',
  'DELETE /v1/staff/catalog/categories/:categoryId',
  'POST /v1/staff/catalog/products',
  'GET /v1/staff/catalog/products',
  'GET /v1/staff/catalog/products/:productId',
  'PATCH /v1/staff/catalog/products/:productId',
  'GET /v1/staff/catalog/products/:productId/options',
  'POST /v1/staff/catalog/products/:productId/options',
  'PATCH /v1/staff/catalog/options/:optionId',
  'DELETE /v1/staff/catalog/options/:optionId',
  'POST /v1/staff/catalog/options/:optionId/values',
  'PATCH /v1/staff/catalog/option-values/:valueId',
  'DELETE /v1/staff/catalog/option-values/:valueId',
  'POST /v1/staff/catalog/products/:productId/publish',
  'POST /v1/staff/catalog/products/:productId/unpublish',
  'POST /v1/staff/catalog/products/:productId/archive',
  'POST /v1/staff/catalog/products/:productId/unarchive',
  'POST /v1/staff/catalog/products/:productId/variants',
  'PATCH /v1/staff/catalog/variants/:variantId',
  'POST /v1/staff/catalog/variants/:variantId/deactivate',
  'PUT /v1/staff/catalog/variants/:variantId/stock',
  'POST /v1/staff/catalog/products/:productId/images',
  'DELETE /v1/staff/catalog/products/:productId/images/:imageId',
  'PATCH /v1/staff/catalog/products/:productId/images/order',
] as const;

export type RouteIsolationKey = keyof typeof routeIsolationCases;
