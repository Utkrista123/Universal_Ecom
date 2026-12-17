import { Writable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { DestinationStream } from 'pino';
import { TestSupportModule } from './support/test-support.module.js';

describe('request log redaction', () => {
  let app: NestExpressApplication;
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
    const testApp = await import('./support/create-test-app.js');
    closeApp = testApp.closeTestApp;
    app = await testApp.createTestApp({
      imports: [TestSupportModule],
      loggerDestination: destination,
    });
  });

  afterAll(async () => {
    await closeApp?.(app);
    if (previousLogLevel === undefined) delete process.env.LOG_LEVEL;
    else process.env.LOG_LEVEL = previousLogLevel;
  });

  it('redacts authorization and cookie headers in emitted request logs', async () => {
    await request(app.getHttpServer())
      .get('/v1/_test/limited')
      .set('Authorization', 'Bearer secret123')
      .set('Cookie', 'session=abc')
      .expect(200);

    const output = logChunks.join('');
    const capturedRequestLines = logChunks
      .flatMap((chunk) => chunk.split('\n'))
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as { msg?: string })
      .filter((line) => line.msg === 'request completed');
    expect(capturedRequestLines.length).toBeGreaterThan(0);
    expect(output).toContain('[REDACTED]');
    expect(output).not.toContain('Bearer secret123');
    expect(output).not.toContain('session=abc');
  });
});
