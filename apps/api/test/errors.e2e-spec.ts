import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { TestSupportModule } from './support/test-support.module.js';
import { closeTestApp, createTestApp } from './support/create-test-app.js';

describe('shared HTTP errors', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createTestApp({ imports: [TestSupportModule] });
  });

  afterAll(async () => closeTestApp(app));

  it('formats an unknown route as a shared 404', async () => {
    const response = await request(app.getHttpServer())
      .get('/v1/route-that-does-not-exist')
      .expect(404);

    expect(response.body.error).toMatchObject({
      code: 'NOT_FOUND',
      message: 'The requested resource was not found.',
      requestId: response.headers['x-request-id'],
    });
  });

  it('hides the thrown error details from 500 responses', async () => {
    const response = await request(app.getHttpServer()).get('/v1/_test/boom').expect(500);

    expect(response.body.error).toMatchObject({
      code: 'INTERNAL_ERROR',
      message: 'Something went wrong.',
      requestId: response.headers['x-request-id'],
    });
    expect(JSON.stringify(response.body)).not.toMatch(/hunter2|secret\.ts|\/srv\/app|stack/);
  });

  it('echoes a valid incoming request ID', async () => {
    const requestId = 'e2e-request-123';
    const response = await request(app.getHttpServer())
      .get('/v1/_test/boom')
      .set('X-Request-Id', requestId)
      .expect(500);

    expect(response.headers['x-request-id']).toBe(requestId);
    expect(response.body.error.requestId).toBe(requestId);
  });

  it.each(['short', 'bad id 123', 'r'.repeat(65)])(
    'replaces invalid request ID %s',
    async (requestId) => {
      const response = await request(app.getHttpServer())
        .get('/v1/_test/boom')
        .set('X-Request-Id', requestId)
        .expect(500);

      expect(response.headers['x-request-id']).toMatch(/^[A-Za-z0-9._-]{8,64}$/);
      expect(response.headers['x-request-id']).not.toBe(requestId);
      expect(response.body.error.requestId).toBe(response.headers['x-request-id']);
    },
  );
});
