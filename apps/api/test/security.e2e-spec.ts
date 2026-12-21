import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppConfigService } from '../src/config/config.service.js';
import { closeTestApp, createTestApp } from './support/create-test-app.js';

describe('HTTP security and CORS', () => {
  let app: NestExpressApplication;
  let storefrontUrl: string;

  beforeAll(async () => {
    app = await createTestApp();
    const settings = app.get(AppConfigService).settings;
    const firstStorefrontUrl = settings.STOREFRONT_URL ?? settings.STOREFRONT_URLS?.split(',')[0];
    if (!firstStorefrontUrl) throw new Error('A storefront URL is required for CORS tests.');
    storefrontUrl = new URL(firstStorefrontUrl.trim()).origin;
  });

  afterAll(async () => closeTestApp(app));

  it('sets standard security headers without enabling x-powered-by', async () => {
    const response = await request(app.getHttpServer()).get('/v1/health/live').expect(200);
    const scriptDirective = response.headers['content-security-policy']
      ?.split(';')
      .map((directive: string) => directive.trim())
      .find((directive: string) => directive.startsWith('script-src '));

    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(scriptDirective).toBe("script-src 'self'");
    expect(response.headers['x-powered-by']).toBeUndefined();
  });

  it('allows configured origins and rejects foreign origins', async () => {
    const allowed = await request(app.getHttpServer())
      .get('/v1/health/live')
      .set('Origin', storefrontUrl)
      .expect(200);
    expect(allowed.headers['access-control-allow-origin']).toBe(storefrontUrl);

    const foreign = await request(app.getHttpServer())
      .get('/v1/health/live')
      .set('Origin', 'https://foreign.example')
      .expect(200);
    expect(foreign.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('handles allowed preflight requests and requests without an Origin header', async () => {
    const preflight = await request(app.getHttpServer())
      .options('/v1/health/live')
      .set('Origin', storefrontUrl)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'Content-Type, X-Request-Id')
      .expect(204);

    expect(preflight.headers['access-control-allow-methods']).toContain('POST');
    expect(preflight.headers['access-control-allow-headers']).toContain('Content-Type');
    expect(preflight.headers['access-control-allow-headers']).toContain('X-Request-Id');
    await request(app.getHttpServer()).get('/v1/health/live').expect(200);
  });
});
