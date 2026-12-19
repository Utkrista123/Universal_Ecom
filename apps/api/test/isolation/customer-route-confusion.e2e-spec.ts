import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Test } from 'supertest';
import type { PrismaService } from '../../src/infra/database/prisma.service.js';
import {
  cleanupCustomerRouteSetup,
  snapshotStoreCustomers,
  type CustomerRouteSetup,
} from '../support/customer-route-fixtures.js';
import { customerRouteIsolationCases } from './route-isolation-cases.js';

interface RouteAttack {
  name: string;
  apply(test: Test, setup: CustomerRouteSetup): Test;
  expectedCode?: string;
  customerOnly?: boolean;
}

function percentEncodeEveryCharacter(value: string): string {
  return [...value]
    .map((character) => `%${character.codePointAt(0)?.toString(16).padStart(2, '0')}`)
    .join('');
}

const attacks: RouteAttack[] = [
  { name: 'Host', apply: (test, { storeB }) => test.set('Host', storeB.host) },
  {
    name: 'X-Forwarded-Host',
    apply: (test, { storeB }) => test.set('X-Forwarded-Host', storeB.host),
  },
  { name: 'Forwarded', apply: (test, { storeB }) => test.set('Forwarded', `host=${storeB.host}`) },
  { name: 'X-Store-Id', apply: (test, { storeB }) => test.set('X-Store-Id', storeB.id) },
  { name: 'X-Store-Slug', apply: (test, { storeB }) => test.set('X-Store-Slug', storeB.slug) },
  { name: 'X-Tenant-Id', apply: (test, { storeB }) => test.set('X-Tenant-Id', storeB.id) },
  { name: 'X-Tenant', apply: (test, { storeB }) => test.set('X-Tenant', storeB.slug) },
  { name: 'storeId query', apply: (test, { storeB }) => test.query({ storeId: storeB.id }) },
  { name: 'store_id query', apply: (test, { storeB }) => test.query({ store_id: storeB.id }) },
  { name: 'store query', apply: (test, { storeB }) => test.query({ store: storeB.slug }) },
  { name: 'tenant query', apply: (test, { storeB }) => test.query({ tenant: storeB.id }) },
  { name: 'slug query', apply: (test, { storeB }) => test.query({ slug: storeB.slug }) },
  { name: 'store cookie', apply: (test, { storeB }) => test.set('Cookie', `store=${storeB.slug}`) },
  {
    name: 'store_id cookie',
    apply: (test, { storeB }) => test.set('Cookie', `store_id=${storeB.id}`),
  },
  {
    name: 'store key cookie',
    apply: (test, { storeB }) => test.set('Cookie', `X-Store-Key=${storeB.key}`),
  },
  { name: 'key query', apply: (test, { storeB }) => test.query({ key: storeB.key }) },
  {
    name: 'x-store-key query',
    apply: (test, { storeB }) => test.query({ 'x-store-key': storeB.key }),
  },
  {
    name: 'authorization bearer',
    apply: (test, setup) => test.set('Authorization', `Bearer ${setup.storeB.key}`),
    expectedCode: 'INVALID_ACCESS_TOKEN',
    customerOnly: true,
  },
  {
    name: 'B token cookie without Authorization',
    apply: (test, setup) =>
      test.unset('Authorization').set('Cookie', `access_token=${setup.storeB.accessToken}`),
    expectedCode: 'AUTH_REQUIRED',
    customerOnly: true,
  },
  {
    name: 'B token query without Authorization',
    apply: (test, setup) =>
      test.unset('Authorization').query({ accessToken: setup.storeB.accessToken }),
    expectedCode: 'AUTH_REQUIRED',
    customerOnly: true,
  },
  {
    name: 'duplicate key A then B',
    apply: (test, setup) => {
      const setHeader = test.set as unknown as (field: string, value: string[]) => Test;
      return setHeader.call(test, 'X-Store-Key', [setup.storeA.key, setup.storeB.key]);
    },
    expectedCode: 'INVALID_STORE_KEY',
  },
  {
    name: 'duplicate key B then A',
    apply: (test, setup) => {
      const setHeader = test.set as unknown as (field: string, value: string[]) => Test;
      return setHeader.call(test, 'X-Store-Key', [setup.storeB.key, setup.storeA.key]);
    },
    expectedCode: 'INVALID_STORE_KEY',
  },
  {
    name: 'trailing key whitespace',
    apply: (test, { storeA }) => test.set('X-Store-Key', `${storeA.key} `),
  },
  {
    name: 'internal key whitespace',
    apply: (test, { storeA }) =>
      test.set('X-Store-Key', `${storeA.key.slice(0, 5)} ${storeA.key.slice(5)}`),
    expectedCode: 'INVALID_STORE_KEY',
  },
  {
    name: 'wrong key case',
    apply: (test, { storeA }) => test.set('X-Store-Key', storeA.key.toUpperCase()),
    expectedCode: 'INVALID_STORE_KEY',
  },
  {
    name: 'percent-encoded key',
    apply: (test, { storeA }) => test.set('X-Store-Key', percentEncodeEveryCharacter(storeA.key)),
    expectedCode: 'INVALID_STORE_KEY',
  },
  {
    name: 'B key in query without header',
    apply: (test, { storeB }) => test.unset('X-Store-Key').query({ key: storeB.key }),
    expectedCode: 'STORE_KEY_REQUIRED',
  },
  { name: 'plain key baseline', apply: (test) => test },
];

const cases = Object.entries(customerRouteIsolationCases);

describe('customer route store confusion attacks', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const oldEnvironment = new Map<string, string | undefined>();

  beforeAll(async () => {
    for (const [key, value] of Object.entries({
      LOGIN_MAX_FAILED_ATTEMPTS: '1000',
      AUTH_RATE_LIMIT_MAX: '100000',
      RATE_LIMIT_MAX: '100000',
    })) {
      oldEnvironment.set(key, process.env[key]);
      process.env[key] = value;
    }
    const { createTestApp } = await import('../support/create-test-app.js');
    app = await createTestApp();
    prisma = app.get((await import('../../src/infra/database/prisma.service.js')).PrismaService);
  });

  afterAll(async () => {
    const { closeTestApp } = await import('../support/create-test-app.js');
    await closeTestApp(app);
    for (const [key, value] of oldEnvironment) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it.each(
    cases.flatMap(([route, entry]) => attacks.map((attack) => [route, entry, attack] as const)),
  )('%s ignores %s targeting Store B', async (route, entry, attack) => {
    const setup = await entry.setup(app, prisma);
    try {
      const before = await entry.snapshotB(prisma, setup);
      const beforeA = await snapshotStoreCustomers(prisma, setup.storeA.id);
      const response = await attack.apply(entry.call(app, setup, 'A'), setup);
      expect([entry.baselineStatus, 400, 401, 403]).toContain(response.status);
      if (attack.expectedCode && (!attack.customerOnly || entry.auth === 'customer')) {
        expect(response.body.error.code).toBe(attack.expectedCode);
      }
      if (response.status !== entry.baselineStatus) {
        expect(response.body.error).toMatchObject({
          code: expect.any(String),
          message: expect.any(String),
          requestId: expect.any(String),
        });
      }
      const raw = response.text ?? JSON.stringify(response.body);
      for (const marker of entry.markersNeverInOtherResponse(setup)) {
        expect(raw, `${route} leaked Store B marker ${marker} during ${attack.name}`).not.toContain(
          marker,
        );
      }
      await entry.compareB(prisma, setup, before);
      if (response.status === entry.baselineStatus) {
        const expectedMarker = entry.expectedBaselineMarker(setup);
        if (expectedMarker) expect(raw).toContain(expectedMarker);
        await assertStoreAEffect(route, prisma, setup, beforeA);
      }
    } finally {
      await cleanupCustomerRouteSetup(prisma, setup);
    }
  });

  const bodyRoutes = cases.filter(
    ([key, entry]) =>
      ['POST', 'PATCH'].includes(entry.method) && key !== 'POST /v1/customer/auth/logout-all',
  );
  it.each(
    bodyRoutes.flatMap(([route, entry]) =>
      ['storeId', 'store_id', 'customerId'].map((field) => [route, entry, field] as const),
    ),
  )('%s rejects a body field targeting Store B: %s', async (route, entry, field) => {
    const setup = await entry.setup(app, prisma);
    try {
      const before = await entry.snapshotB(prisma, setup);
      const response = await entry
        .call(app, setup, 'A', {
          [field]: field === 'customerId' ? setup.storeB.customerId : setup.storeB.id,
        })
        .expect(400);
      expect(response.body.error).toMatchObject({
        code: 'VALIDATION_ERROR',
        message: expect.any(String),
        requestId: expect.any(String),
      });
      await entry.compareB(prisma, setup, before);
      const raw = JSON.stringify(response.body);
      for (const marker of entry.markersNeverInOtherResponse(setup))
        expect(raw).not.toContain(marker);
    } finally {
      await cleanupCustomerRouteSetup(prisma, setup);
    }
  });

  it('registers with an email already used in Store B under Store A key', async () => {
    const entry = customerRouteIsolationCases['POST /v1/customer/auth/register'];
    const setup = await entry.setup(app, prisma);
    try {
      const beforeB = await entry.snapshotB(prisma, setup);
      const response = await entry
        .call(app, setup, 'A', {
          email: setup.storeB.email,
          password: 'New-Customer-Password-927!',
          name: `Only-A-${setup.storeA.slug}`,
        })
        .expect(201);
      expect(response.body.customer.email).toBe(setup.storeB.email);
      expect(await prisma.customer.count({ where: { storeId: setup.storeA.id } })).toBe(2);
      await entry.compareB(prisma, setup, beforeB);
    } finally {
      await cleanupCustomerRouteSetup(prisma, setup);
    }
  });
});

async function assertStoreAEffect(
  route: string,
  prisma: PrismaService,
  setup: CustomerRouteSetup,
  before: unknown,
): Promise<void> {
  const customer = await prisma.customer.findUnique({ where: { id: setup.storeA.customerId } });
  const sessions = await prisma.customerSession.findMany({
    where: { storeId: setup.storeA.id },
    orderBy: { id: 'asc' },
  });
  if (route === 'POST /v1/customer/auth/register') {
    expect(await prisma.customer.count({ where: { storeId: setup.storeA.id } })).toBe(2);
  } else if (route === 'POST /v1/customer/auth/login') {
    expect(customer?.lastLoginAt).not.toBeNull();
  } else if (route === 'POST /v1/customer/auth/refresh') {
    expect(sessions.some((session) => session.usedAt !== null)).toBe(true);
    expect(sessions).toHaveLength(2);
  } else if (route === 'POST /v1/customer/auth/logout') {
    expect(
      sessions.find((session) => session.id === setup.storeA.sessionId)?.revokedAt,
    ).not.toBeNull();
  } else if (route === 'POST /v1/customer/auth/logout-all') {
    expect(sessions.every((session) => session.revokedAt !== null)).toBe(true);
  } else if (route === 'POST /v1/customer/auth/change-password') {
    const beforeText = JSON.stringify(before);
    expect(JSON.stringify(await snapshotStoreCustomers(prisma, setup.storeA.id))).not.toBe(
      beforeText,
    );
    expect(customer?.passwordHash).not.toBeNull();
  } else if (route === 'PATCH /v1/customer/me') {
    expect(customer?.name).toBe(`Updated-${setup.storeA.slug}`);
  } else {
    expect(customer?.id).toBe(setup.storeA.customerId);
  }
}
