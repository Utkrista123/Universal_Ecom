import { Writable } from 'node:stream';
import request from 'supertest';
import type { DestinationStream } from 'pino';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { PrismaService } from '../../src/infra/database/prisma.service.js';
import {
  cleanupAuthStores,
  createAuthStoreFixture,
  meRequest,
  STRONG_PASSWORD,
  uniqueEmail,
  uniqueMarker,
  type AuthStoreFixture,
} from './auth-fixtures.js';
import { startAuthTestApplication, type AuthTestApplication } from './auth-e2e-setup.js';

interface CapturedLog {
  msg?: string;
  storeSlug?: string;
  customerId?: string;
  req?: { id?: string };
  reqId?: string;
  requestId?: string;
}

function requestId(log: CapturedLog): string | undefined {
  return log.req?.id ?? log.reqId ?? log.requestId;
}

describe('customer auth request logs e2e', () => {
  vi.setConfig({ testTimeout: 20_000 });
  let running: AuthTestApplication | undefined;
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const lines: string[] = [];
  const oldLogLevel = process.env.LOG_LEVEL;

  beforeAll(async () => {
    process.env.LOG_LEVEL = 'info';
    const destination = new Writable({
      write(chunk: Buffer, _encoding, callback) {
        lines.push(chunk.toString());
        callback();
      },
    }) as DestinationStream;
    running = await startAuthTestApplication({ loggerDestination: destination });
    app = running.app;
    prisma = running.prisma;
  });
  afterAll(async () => {
    await running?.close();
    if (oldLogLevel === undefined) delete process.env.LOG_LEVEL;
    else process.env.LOG_LEVEL = oldLogLevel;
  });

  it('redacts secrets and emails and binds store and customer IDs to request logs', async () => {
    const stores: AuthStoreFixture[] = [];
    try {
      const store = await createAuthStoreFixture(prisma);
      stores.push(store);
      const email = uniqueEmail();
      const name = `Log customer ${uniqueMarker()}`;
      const registerId = `auth-register-${uniqueMarker()}`;
      const register = await request(app.getHttpServer())
        .post('/v1/customer/auth/register')
        .set('X-Store-Key', store.key)
        .set('X-Request-Id', registerId)
        .send({ email, password: STRONG_PASSWORD, name })
        .expect(201);
      const customerId = register.body.customer.id as string;
      const accessToken = register.body.accessToken as string;
      const refreshToken = register.body.refreshToken as string;
      const authorization = `Bearer ${accessToken}`;

      await request(app.getHttpServer())
        .post('/v1/customer/auth/login')
        .set('X-Store-Key', store.key)
        .set('X-Request-Id', `auth-login-ok-${uniqueMarker()}`)
        .send({ email, password: STRONG_PASSWORD })
        .expect(200);
      await request(app.getHttpServer())
        .post('/v1/customer/auth/login')
        .set('X-Store-Key', store.key)
        .set('X-Request-Id', `auth-login-fail-${uniqueMarker()}`)
        .send({ email, password: 'Wrong-Log-Password-77!' })
        .expect(401);
      await request(app.getHttpServer())
        .post('/v1/customer/auth/refresh')
        .set('X-Store-Key', store.key)
        .set('X-Request-Id', `auth-refresh-${uniqueMarker()}`)
        .send({ refreshToken })
        .expect(200);
      await meRequest(app, store, accessToken).set('X-Request-Id', 'auth-me-logging').expect(200);

      const databaseCustomer = await prisma.customer.findUniqueOrThrow({
        where: { id: customerId },
        select: { passwordHash: true },
      });
      const sessionRows = await prisma.customerSession.findMany({
        where: { storeId: store.id },
        select: { tokenHash: true },
      });
      const secretValues = [
        STRONG_PASSWORD,
        'Wrong-Log-Password-77!',
        accessToken,
        refreshToken,
        store.key,
        authorization,
        email,
        databaseCustomer.passwordHash,
        ...sessionRows.map((row) => row.tokenHash),
      ];
      const parsedLines = lines
        .flatMap((chunk) => chunk.split('\n'))
        .filter(Boolean)
        .map((line) => JSON.parse(line) as CapturedLog);
      const serializedLines = parsedLines.map((line) => JSON.stringify(line));
      const leakFound = serializedLines.some((line) =>
        secretValues.some((secret) => line.includes(secret)),
      );
      expect(leakFound).toBe(false);

      const completed = parsedLines.filter((line) => line.msg === 'request completed');
      expect(completed.length).toBeGreaterThan(0);
      expect(completed.every((line) => line.storeSlug === store.slug)).toBe(true);
      const meLine = completed.find((line) => requestId(line) === 'auth-me-logging');
      expect(meLine?.customerId).toBe(customerId);
      expect(completed.some((line) => requestId(line) === registerId)).toBe(true);
    } finally {
      await cleanupAuthStores(prisma, stores);
    }
  });
});
