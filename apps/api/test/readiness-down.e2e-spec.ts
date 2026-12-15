import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { PrismaService } from '../src/infra/database/prisma.service.js';
import { closeTestApp, createTestApp } from './support/create-test-app.js';

describe('database readiness failure', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createTestApp({
      overrides: [
        {
          token: PrismaService,
          value: {
            $queryRaw: vi
              .fn()
              .mockRejectedValue(
                new Error('connect ECONNREFUSED 10.0.0.5:5432 user=app password=secret'),
              ),
          },
        },
      ],
    });
  });

  afterAll(async () => closeTestApp(app));

  it('returns only the shared safe error while liveness remains available', async () => {
    const readyResponse = await request(app.getHttpServer()).get('/v1/health/ready').expect(503);

    expect(readyResponse.body).toEqual({
      error: {
        code: 'SERVICE_UNAVAILABLE',
        message: 'Service is not ready.',
        requestId: readyResponse.headers['x-request-id'],
      },
    });
    expect(readyResponse.body.error.requestId).toMatch(/^[A-Za-z0-9._-]{8,64}$/);
    expect(JSON.stringify(readyResponse.body)).not.toMatch(
      /ECONNREFUSED|10\.0\.0\.5|secret|password/,
    );

    await request(app.getHttpServer()).get('/v1/health/live').expect(200).expect({ status: 'ok' });
  });
});
