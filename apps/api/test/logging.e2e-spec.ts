import { Writable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { DestinationStream } from 'pino';
import { TestSupportModule } from './support/test-support.module.js';
import { closeTestApp, createTestApp } from './support/create-test-app.js';

describe('request log redaction', () => {
  let app: NestExpressApplication;
  const logChunks: string[] = [];

  beforeAll(async () => {
    const destination = new Writable({
      write(chunk: Buffer, _encoding, callback) {
        logChunks.push(chunk.toString());
        callback();
      },
    }) as DestinationStream;
    app = await createTestApp({
      imports: [TestSupportModule],
      loggerDestination: destination,
    });
  });

  afterAll(async () => closeTestApp(app));

  it('redacts authorization and cookie headers in emitted request logs', async () => {
    await request(app.getHttpServer())
      .get('/v1/_test/limited')
      .set('Authorization', 'Bearer secret123')
      .set('Cookie', 'session=abc')
      .expect(200);

    const output = logChunks.join('');
    expect(output).toContain('[REDACTED]');
    expect(output).not.toContain('Bearer secret123');
    expect(output).not.toContain('session=abc');
  });
});
