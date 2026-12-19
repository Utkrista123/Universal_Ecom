import { Writable } from 'node:stream';
import request from 'supertest';
import type { DestinationStream } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { PrismaService } from '../../src/infra/database/prisma.service.js';
import {
  cleanupCustomerRouteSetup,
  type CustomerRouteSetup,
} from '../support/customer-route-fixtures.js';
import {
  CUSTOMER_ROUTE_PASSWORD,
  createCustomerRouteSetup,
} from '../support/customer-route-fixtures.js';

interface RequestLog {
  msg?: string;
  storeSlug?: string;
  customerId?: string;
  req?: { id?: string };
  reqId?: string;
  requestId?: string;
}

function requestIdOf(log: RequestLog): string | undefined {
  return log.req?.id ?? log.reqId ?? log.requestId;
}

describe('customer request log isolation', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let setup: CustomerRouteSetup;
  const chunks: string[] = [];
  const oldEnvironment = new Map<string, string | undefined>();

  beforeAll(async () => {
    for (const [key, value] of Object.entries({
      LOG_LEVEL: 'info',
      LOGIN_MAX_FAILED_ATTEMPTS: '1000',
      AUTH_RATE_LIMIT_MAX: '100000',
      RATE_LIMIT_MAX: '100000',
    })) {
      oldEnvironment.set(key, process.env[key]);
      process.env[key] = value;
    }
    const destination = new Writable({
      write(chunk: Buffer, _encoding, callback) {
        chunks.push(chunk.toString());
        callback();
      },
    }) as DestinationStream;
    const { createTestApp } = await import('../support/create-test-app.js');
    app = await createTestApp({ loggerDestination: destination });
    prisma = app.get((await import('../../src/infra/database/prisma.service.js')).PrismaService);
    setup = await createCustomerRouteSetup(app, prisma);
  });

  afterAll(async () => {
    if (setup) await cleanupCustomerRouteSetup(prisma, setup);
    const { closeTestApp } = await import('../support/create-test-app.js');
    await closeTestApp(app);
    for (const [key, value] of oldEnvironment) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('keeps 40 parallel authenticated request logs aligned and secret-free', async () => {
    const expected = new Map<string, typeof setup.storeA>();
    const completedRequests = await Promise.all(
      Array.from({ length: 40 }, (_, index) => {
        const store = index % 2 === 0 ? setup.storeA : setup.storeB;
        const requestId = `customer-log-${index.toString().padStart(2, '0')}`;
        expected.set(requestId, store);
        return request(app.getHttpServer())
          .get('/v1/customer/me')
          .set('X-Store-Key', store.key)
          .set('Authorization', `Bearer ${store.accessToken}`)
          .set('X-Request-Id', requestId)
          .expect(200);
      }),
    );
    expect(completedRequests).toHaveLength(40);

    const lines = chunks
      .flatMap((chunk) => chunk.split('\n'))
      .filter(Boolean)
      .map((line) => JSON.parse(line) as RequestLog);
    const matchingLines = lines.filter((line) => expected.has(requestIdOf(line) ?? ''));
    const requestCompleted = matchingLines.filter((line) => line.msg === 'request completed');
    expect(requestCompleted).toHaveLength(40);
    for (const line of requestCompleted) {
      const requestId = requestIdOf(line);
      if (!requestId) throw new Error('A customer request log omitted its request ID.');
      const store = expected.get(requestId);
      if (!store) throw new Error(`Unexpected customer request ID ${requestId}.`);
      expect(line.storeSlug).toBe(store.slug);
      expect(line.customerId).toBe(store.customerId);
      const other = store.id === setup.storeA.id ? setup.storeB : setup.storeA;
      const serialized = JSON.stringify(line);
      for (const marker of [other.slug, other.id, other.customerId, other.email]) {
        expect(serialized).not.toContain(marker);
      }
    }

    const [customerA, customerB, sessionsA, sessionsB] = await Promise.all([
      prisma.customer.findUnique({
        where: { id: setup.storeA.customerId },
        select: { passwordHash: true },
      }),
      prisma.customer.findUnique({
        where: { id: setup.storeB.customerId },
        select: { passwordHash: true },
      }),
      prisma.customerSession.findMany({
        where: { storeId: setup.storeA.id },
        select: { tokenHash: true },
      }),
      prisma.customerSession.findMany({
        where: { storeId: setup.storeB.id },
        select: { tokenHash: true },
      }),
    ]);
    const secrets = [
      setup.storeA.key,
      setup.storeB.key,
      setup.storeA.email,
      setup.storeB.email,
      setup.storeA.accessToken,
      setup.storeB.accessToken,
      setup.storeA.refreshToken,
      setup.storeB.refreshToken,
      CUSTOMER_ROUTE_PASSWORD,
      customerA?.passwordHash,
      customerB?.passwordHash,
      ...sessionsA.map(({ tokenHash }) => tokenHash),
      ...sessionsB.map(({ tokenHash }) => tokenHash),
    ].filter((value): value is string => value !== undefined);
    for (const line of matchingLines) {
      const serialized = JSON.stringify(line);
      for (const secret of secrets) expect(serialized).not.toContain(secret);
      for (const privateField of [
        'passwordHash',
        'password_hash',
        'tokenHash',
        'token_hash',
        'accessToken',
        'refreshToken',
      ]) {
        expect(serialized).not.toContain(privateField);
      }
    }
  });
});
