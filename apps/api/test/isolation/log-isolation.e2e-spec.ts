import { Writable } from 'node:stream';
import request from 'supertest';
import type { DestinationStream } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { PrismaService } from '../../src/infra/database/prisma.service.js';
import { routeIsolationCases } from './route-isolation-cases.js';

interface JsonLog {
  msg?: string;
  storeSlug?: string;
  req?: { id?: string };
  reqId?: string;
  requestId?: string;
}

function requestIdFromLog(log: JsonLog): string | undefined {
  return log.req?.id ?? log.reqId ?? log.requestId;
}

describe('tenant request log isolation', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const logChunks: string[] = [];
  let previousLogLevel: string | undefined;
  let closeApp: ((application: NestExpressApplication | undefined) => Promise<void>) | undefined;

  beforeAll(async () => {
    previousLogLevel = process.env.LOG_LEVEL;
    process.env.LOG_LEVEL = 'info';
    const destination = new Writable({
      write(chunk: Buffer, _encoding, callback) {
        logChunks.push(chunk.toString());
        callback();
      },
    }) as DestinationStream;
    const testApp = await import('../support/create-test-app.js');
    closeApp = testApp.closeTestApp;
    app = await testApp.createTestApp({ loggerDestination: destination });
    prisma = app.get(PrismaService);
  });
  afterAll(async () => {
    await closeApp?.(app);
    if (previousLogLevel === undefined) delete process.env.LOG_LEVEL;
    else process.env.LOG_LEVEL = previousLogLevel;
  });

  it('keeps store slugs aligned with each request id under parallel traffic', async () => {
    const setup = await routeIsolationCases['GET /v1/store'].setup(prisma);
    try {
      const expectedByRequestId = new Map<string, string>();
      const requests = await Promise.all(
        Array.from({ length: 40 }, (_, index) => {
          const store = index % 2 === 0 ? setup.storeA : setup.storeB;
          const requestId = `tenant-log-${index.toString().padStart(2, '0')}`;
          expectedByRequestId.set(requestId, store.slug);
          return request(app.getHttpServer())
            .get('/v1/store')
            .set('X-Store-Key', store.key)
            .set('X-Request-Id', requestId)
            .expect(200);
        }),
      );
      expect(requests).toHaveLength(40);

      const parsedLines = logChunks
        .flatMap((chunk) => chunk.split('\n'))
        .filter((line) => line.length > 0)
        .map((line) => JSON.parse(line) as JsonLog);
      const requestLines = parsedLines.filter((line) =>
        expectedByRequestId.has(requestIdFromLog(line) ?? ''),
      );
      const completedLines = requestLines.filter((line) => line.msg === 'request completed');
      expect(completedLines).toHaveLength(40);

      for (const line of requestLines) {
        const requestId = requestIdFromLog(line);
        if (!requestId) throw new Error('Captured request log was missing its request id.');
        const expectedSlug = expectedByRequestId.get(requestId);
        expect(line.storeSlug, `request ${requestId} has the wrong tenant slug`).toBe(expectedSlug);
        const oppositeSlug =
          expectedSlug === setup.storeA.slug ? setup.storeB.slug : setup.storeA.slug;
        expect(JSON.stringify(line)).not.toContain(oppositeSlug);
      }
      for (const line of parsedLines) {
        expect(JSON.stringify(line)).not.toContain(setup.storeA.key);
        expect(JSON.stringify(line)).not.toContain(setup.storeB.key);
      }
    } finally {
      const ids = [setup.storeA.id, setup.storeB.id];
      await prisma.$transaction([
        prisma.storeApiKey.deleteMany({ where: { storeId: { in: ids } } }),
        prisma.storeSettings.deleteMany({ where: { storeId: { in: ids } } }),
        prisma.storeDomain.deleteMany({ where: { storeId: { in: ids } } }),
        prisma.store.deleteMany({ where: { id: { in: ids } } }),
      ]);
    }
  });
});
