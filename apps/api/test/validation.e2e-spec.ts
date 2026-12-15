import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { TestSupportModule } from './support/test-support.module.js';
import { closeTestApp, createTestApp } from './support/create-test-app.js';

describe('Zod request validation', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createTestApp({ imports: [TestSupportModule] });
  });

  afterAll(async () => closeTestApp(app));

  it('returns the parsed body', async () => {
    await request(app.getHttpServer())
      .post('/v1/_test/echo')
      .send({ name: '  Widget  ', quantity: 2 })
      .expect(200)
      .expect({ name: 'Widget', quantity: 2 });
  });

  it.each([
    { name: 'missing field', body: { quantity: 2 }, path: 'name' },
    { name: 'wrong type', body: { name: 'Widget', quantity: 'two' }, path: 'quantity' },
    { name: 'out-of-range number', body: { name: 'Widget', quantity: 101 }, path: 'quantity' },
    {
      name: 'unknown field',
      body: { name: 'Widget', quantity: 2, unexpected: 'never-echo-this-value' },
      path: 'unexpected',
    },
  ])('rejects $name without echoing the submitted data', async ({ body, path }) => {
    const response = await request(app.getHttpServer())
      .post('/v1/_test/echo')
      .send(body)
      .expect(400);

    expect(response.body.error).toMatchObject({
      code: 'VALIDATION_ERROR',
      message: 'Request validation failed.',
      requestId: response.headers['x-request-id'],
    });
    expect(response.body.error.details).toEqual(
      expect.arrayContaining([expect.objectContaining({ path, message: expect.any(String) })]),
    );
    expect(JSON.stringify(response.body)).not.toContain('never-echo-this-value');
  });
});
