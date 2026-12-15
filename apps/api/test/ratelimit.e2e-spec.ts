import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { TestSupportModule } from './support/test-support.module.js';
import { closeTestApp, createTestApp } from './support/create-test-app.js';

describe('request rate limits', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createTestApp({ imports: [TestSupportModule] });
  });

  afterAll(async () => closeTestApp(app));

  it('returns a shared 429 response on the fourth limited request', async () => {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      await request(app.getHttpServer()).get('/v1/_test/limited').expect(200);
    }

    const response = await request(app.getHttpServer()).get('/v1/_test/limited').expect(429);

    expect(response.headers['retry-after']).toBeDefined();
    expect(response.body.error).toMatchObject({
      code: 'RATE_LIMITED',
      message: 'Too many requests. Please try again later.',
      requestId: response.headers['x-request-id'],
    });
  });

  it('never rate limits the liveness or readiness probes', async () => {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      await request(app.getHttpServer()).get('/v1/health/live').expect(200);
    }
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await request(app.getHttpServer()).get('/v1/health/ready').expect(200);
    }
  });
});
