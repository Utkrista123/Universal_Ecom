import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { closeTestApp, createTestApp } from './support/create-test-app.js';

describe('health endpoints', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => closeTestApp(app));

  it('reports liveness and returns a request ID', async () => {
    const response = await request(app.getHttpServer()).get('/v1/health/live').expect(200);

    expect(response.body).toEqual({ status: 'ok' });
    expect(response.headers['x-request-id']).toMatch(/^[A-Za-z0-9._-]{8,64}$/);
  });

  it('reports readiness after checking the real test database', async () => {
    await request(app.getHttpServer())
      .get('/v1/health/ready')
      .expect(200)
      .expect({ status: 'ok', checks: { database: 'up' } });
  });
});
