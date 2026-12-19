import { randomBytes } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { generateStoreKey } from '../../src/modules/stores/store-key.js';
import type { PrismaService } from '../../src/infra/database/prisma.service.js';

export interface AuthStoreFixture {
  id: string;
  slug: string;
  host: string;
  key: string;
}

export interface RegisteredCustomer {
  id: string;
  email: string;
  name: string;
  token: string;
  refreshToken: string;
}

export const STRONG_PASSWORD = 'Demo-Strong-Passphrase-943!';

export function uniqueMarker(): string {
  return randomBytes(6).toString('hex');
}

export function uniqueEmail(): string {
  return `t-${uniqueMarker()}@example.test`;
}

export async function createAuthStoreFixture(prisma: PrismaService): Promise<AuthStoreFixture> {
  const marker = uniqueMarker();
  const slug = `t-${marker}`;
  const host = `t-${marker}.localhost`;
  const key = generateStoreKey();
  const store = await prisma.store.create({
    data: { slug, name: `Auth test ${marker}`, currency: 'NPR', timezone: 'Asia/Kathmandu' },
    select: { id: true },
  });
  const fixture = { id: store.id, slug, host, key: key.key };
  try {
    await prisma.storeDomain.create({
      data: { storeId: store.id, host, isPrimary: true, verifiedAt: new Date() },
    });
    await prisma.storeSettings.create({ data: { storeId: store.id } });
    await prisma.storeApiKey.create({
      data: {
        storeId: store.id,
        name: 'Auth test key',
        keyPrefix: key.prefix,
        keyHash: key.hash,
        lastUsedAt: new Date(),
      },
    });
    return fixture;
  } catch (error) {
    await cleanupAuthStores(prisma, [fixture]);
    throw error;
  }
}

export async function cleanupAuthStores(
  prisma: PrismaService,
  stores: readonly AuthStoreFixture[],
): Promise<void> {
  const storeIds = stores.map((store) => store.id);
  if (storeIds.length === 0) return;
  await prisma.$transaction([
    prisma.customerSession.deleteMany({ where: { storeId: { in: storeIds } } }),
    prisma.customer.deleteMany({ where: { storeId: { in: storeIds } } }),
    prisma.storeApiKey.deleteMany({ where: { storeId: { in: storeIds } } }),
    prisma.storeSettings.deleteMany({ where: { storeId: { in: storeIds } } }),
    prisma.storeDomain.deleteMany({ where: { storeId: { in: storeIds } } }),
    prisma.store.deleteMany({ where: { id: { in: storeIds } } }),
  ]);
}

export function registerCustomer(
  app: NestExpressApplication,
  store: AuthStoreFixture,
  input: { email?: string; password?: string; name?: string; phone?: string } = {},
) {
  const payload = {
    email: input.email ?? uniqueEmail(),
    password: input.password ?? STRONG_PASSWORD,
    name: input.name ?? `Customer ${uniqueMarker()}`,
    ...(input.phone === undefined ? {} : { phone: input.phone }),
  };
  return request(app.getHttpServer())
    .post('/v1/customer/auth/register')
    .set('X-Store-Key', store.key)
    .send(payload);
}

export function meRequest(app: NestExpressApplication, store: AuthStoreFixture, token: string) {
  return request(app.getHttpServer())
    .get('/v1/customer/me')
    .set('X-Store-Key', store.key)
    .set('Authorization', `Bearer ${token}`);
}

export function expectSharedError(
  body: unknown,
  code: string,
  message: string,
): asserts body is { error: { code: string; message: string; requestId: string } } {
  expect(body).toEqual({
    error: { code, message, requestId: expect.any(String) },
  });
}

export function expectValidationError(
  response: { status: number; body: unknown },
  expected: { path: string; messageIncludes: string },
): void {
  expect(response.status).toBe(400);
  expect(response.body).toMatchObject({
    error: {
      code: 'VALIDATION_ERROR',
      message: 'Request validation failed.',
      requestId: expect.any(String),
      details: expect.any(Array),
    },
  });
  const body = response.body as {
    error: { requestId: string; details: Array<{ path: string; message: string }> };
  };
  expect(body.error.requestId.length).toBeGreaterThan(0);
  expect(body.error.details).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        path: expected.path,
        message: expect.stringContaining(expected.messageIncludes),
      }),
    ]),
  );
}
