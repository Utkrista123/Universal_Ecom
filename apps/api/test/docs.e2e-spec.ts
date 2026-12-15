import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { closeTestApp, createTestApp } from './support/create-test-app.js';

describe('OpenAPI routes', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => closeTestApp(app));

  it('serves the UI with relaxed CSP and the JSON document with health paths', async () => {
    const ui = await request(app.getHttpServer()).get('/v1/docs').expect(200);
    expect(ui.headers['content-security-policy']).toContain("script-src 'self' 'unsafe-inline'");

    const response = await request(app.getHttpServer()).get('/v1/docs-json').expect(200);
    expect(response.body.paths).toHaveProperty('/v1/health/live');
    expect(response.body.paths).toHaveProperty('/v1/health/ready');
  });

  it('keeps the policy strict on ordinary API routes', async () => {
    const response = await request(app.getHttpServer()).get('/v1/health/live').expect(200);
    const scriptDirective = response.headers['content-security-policy']
      ?.split(';')
      .map((directive: string) => directive.trim())
      .find((directive: string) => directive.startsWith('script-src '));

    expect(scriptDirective).toBe("script-src 'self'");
  });
});
