import type { NestExpressApplication } from '@nestjs/platform-express';
import request, { type Test } from 'supertest';
import type { PrismaService } from '../../src/infra/database/prisma.service.js';
import {
  cleanupTestStoreFixtures,
  createTestStoreFixture,
  type TestStoreFixture,
} from '../support/store-fixtures.js';

export interface RouteIsolationSetup {
  storeA: TestStoreFixture;
  storeB: TestStoreFixture;
  markersA: string[];
  markersB: string[];
}

export interface RouteIsolationCase {
  description: string;
  setup(prisma: PrismaService): Promise<RouteIsolationSetup>;
  call(app: NestExpressApplication, key: string): Test;
  markersNeverInOtherResponse: (setup: RouteIsolationSetup) => string[];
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
    return {
      storeA,
      storeB,
      markersA: [nameA, emailA, storeA.id, storeA.slug, storeA.host],
      markersB: [nameB, emailB, storeB.id, storeB.slug, storeB.host],
    };
  } catch (error) {
    await cleanupTestStoreFixtures(prisma, stores);
    throw error;
  }
}

export const routeIsolationCases = {
  'GET /v1/store': {
    description: 'returns the storefront profile selected by the store key',
    setup: setupStores,
    call: (app, key) => request(app.getHttpServer()).get('/v1/store').set('X-Store-Key', key),
    markersNeverInOtherResponse: ({ markersB }) => markersB,
  },
  'GET /v1/_test/storefront-profile': {
    description: 'reads the ambient tenant storefront profile',
    setup: setupStores,
    call: (app, key) =>
      request(app.getHttpServer()).get('/v1/_test/storefront-profile').set('X-Store-Key', key),
    markersNeverInOtherResponse: ({ markersB }) => markersB,
  },
  'POST /v1/_test/storefront-write': {
    description: 'updates only the current store settings through the ambient client',
    setup: setupStores,
    call: (app, key) =>
      request(app.getHttpServer()).post('/v1/_test/storefront-write').set('X-Store-Key', key),
    markersNeverInOtherResponse: ({ markersB }) => markersB,
  },
} satisfies Record<string, RouteIsolationCase>;

export type RouteIsolationKey = keyof typeof routeIsolationCases;
