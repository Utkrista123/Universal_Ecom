import { Buffer } from 'node:buffer';
import { SignJWT } from 'jose';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { PrismaService } from '../../src/infra/database/prisma.service.js';
import {
  cleanupAuthStores,
  createAuthStoreFixture,
  expectSharedError,
  registerCustomer,
  uniqueEmail,
  type AuthStoreFixture,
} from './auth-fixtures.js';
import { startAuthTestApplication } from './auth-e2e-setup.js';

const issuer = 'universal-ecom-api';

describe('customer token confusion e2e', () => {
  vi.setConfig({ testTimeout: 20_000 });
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let close: (() => Promise<void>) | undefined;
  beforeAll(async () => {
    const started = await startAuthTestApplication();
    app = started.app;
    prisma = started.prisma;
    close = started.close;
  });
  afterAll(async () => {
    await close?.();
  });

  async function customerFixture(stores: AuthStoreFixture[]) {
    const store = await createAuthStoreFixture(prisma);
    stores.push(store);
    const registered = await registerCustomer(app, store, { email: uniqueEmail() }).expect(201);
    return { store, registered };
  }

  async function signCustomer(
    claims: {
      sub?: string;
      sid?: string;
      storeId?: string;
      iss?: string;
      aud?: string;
      exp?: number;
    },
    secret = process.env.JWT_ACCESS_SECRET_CUSTOMER,
    algorithm = 'HS256',
  ): Promise<string> {
    if (!secret) throw new Error('Test customer signing secret was not configured.');
    let jwt = new SignJWT({
      ...(claims.sub ? { sub: claims.sub } : {}),
      ...(claims.sid ? { sid: claims.sid } : {}),
      ...(claims.storeId ? { storeId: claims.storeId } : {}),
    }).setProtectedHeader({ alg: algorithm, typ: 'JWT' });
    jwt = jwt
      .setIssuer(claims.iss ?? issuer)
      .setAudience(claims.aud ?? 'customer')
      .setIssuedAt();
    jwt = jwt
      .setExpirationTime(claims.exp ?? Math.floor(Date.now() / 1000) + 300)
      .setJti('0193d5e0-6c48-7c22-84a1-923100000099');
    return jwt.sign(new TextEncoder().encode(secret));
  }

  function expectAuthFailure(
    response: { body: unknown; headers: Record<string, string> },
    code: string,
    message: string,
  ) {
    expectSharedError(response.body, code, message);
    expect(response.headers['www-authenticate']).toBe('Bearer');
  }

  it('rejects a store A token with store B key', async () => {
    const stores: AuthStoreFixture[] = [];
    try {
      const { registered } = await customerFixture(stores);
      const storeB = await createAuthStoreFixture(prisma);
      stores.push(storeB);
      const response = await request(app.getHttpServer())
        .get('/v1/customer/me')
        .set('X-Store-Key', storeB.key)
        .set('Authorization', `Bearer ${registered.body.accessToken}`)
        .expect(401);
      expectAuthFailure(response, 'INVALID_ACCESS_TOKEN', 'The access token is not valid.');
    } finally {
      await cleanupAuthStores(prisma, stores);
    }
  });

  it('rejects a staff-audience token signed with the staff secret', async () => {
    const stores: AuthStoreFixture[] = [];
    try {
      const { store, registered } = await customerFixture(stores);
      const secret = process.env.JWT_ACCESS_SECRET_STAFF;
      if (!secret) throw new Error('Test staff signing secret was not configured.');
      const token = await new SignJWT({
        sub: registered.body.customer.id,
        sid: '0193d5e0-6c48-7c22-84a1-923100000099',
        storeId: store.id,
        role: 'STAFF',
        platform: false,
      })
        .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
        .setIssuer(issuer)
        .setAudience('staff')
        .setIssuedAt()
        .setExpirationTime('5m')
        .setJti('0193d5e0-6c48-7c22-84a1-923100000098')
        .sign(new TextEncoder().encode(secret));
      const response = await request(app.getHttpServer())
        .get('/v1/customer/me')
        .set('X-Store-Key', store.key)
        .set('Authorization', `Bearer ${token}`)
        .expect(401);
      expectAuthFailure(response, 'INVALID_ACCESS_TOKEN', 'The access token is not valid.');
    } finally {
      await cleanupAuthStores(prisma, stores);
    }
  });

  it('rejects a customer token signed with the wrong secret', async () => {
    const stores: AuthStoreFixture[] = [];
    try {
      const { store, registered } = await customerFixture(stores);
      const token = await signCustomer(
        { sub: registered.body.customer.id, sid: registered.body.customer.id, storeId: store.id },
        'wrong-secret-for-customer-token',
      );
      const response = await request(app.getHttpServer())
        .get('/v1/customer/me')
        .set('X-Store-Key', store.key)
        .set('Authorization', `Bearer ${token}`)
        .expect(401);
      expectAuthFailure(response, 'INVALID_ACCESS_TOKEN', 'The access token is not valid.');
    } finally {
      await cleanupAuthStores(prisma, stores);
    }
  });

  it('rejects an alg none token', async () => {
    const stores: AuthStoreFixture[] = [];
    try {
      const { store, registered } = await customerFixture(stores);
      const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
      const payload = Buffer.from(
        JSON.stringify({
          iss: issuer,
          aud: 'customer',
          sub: registered.body.customer.id,
          sid: '0193d5e0-6c48-7c22-84a1-923100000099',
          storeId: store.id,
          jti: '0193d5e0-6c48-7c22-84a1-923100000098',
          iat: 1,
          exp: 4_000_000_000,
        }),
      ).toString('base64url');
      const response = await request(app.getHttpServer())
        .get('/v1/customer/me')
        .set('X-Store-Key', store.key)
        .set('Authorization', `Bearer ${header}.${payload}.AA`)
        .expect(401);
      expectAuthFailure(response, 'INVALID_ACCESS_TOKEN', 'The access token is not valid.');
    } finally {
      await cleanupAuthStores(prisma, stores);
    }
  });

  it('rejects an HS512 customer token', async () => {
    const stores: AuthStoreFixture[] = [];
    try {
      const { store, registered } = await customerFixture(stores);
      const token = await signCustomer(
        {
          sub: registered.body.customer.id,
          sid: '0193d5e0-6c48-7c22-84a1-923100000099',
          storeId: store.id,
        },
        process.env.JWT_ACCESS_SECRET_CUSTOMER,
        'HS512',
      );
      const response = await request(app.getHttpServer())
        .get('/v1/customer/me')
        .set('X-Store-Key', store.key)
        .set('Authorization', `Bearer ${token}`)
        .expect(401);
      expectAuthFailure(response, 'INVALID_ACCESS_TOKEN', 'The access token is not valid.');
    } finally {
      await cleanupAuthStores(prisma, stores);
    }
  });

  it('rejects a token with the wrong issuer', async () => {
    const stores: AuthStoreFixture[] = [];
    try {
      const { store, registered } = await customerFixture(stores);
      const token = await signCustomer({
        sub: registered.body.customer.id,
        sid: '0193d5e0-6c48-7c22-84a1-923100000099',
        storeId: store.id,
        iss: 'wrong-issuer',
      });
      const response = await request(app.getHttpServer())
        .get('/v1/customer/me')
        .set('X-Store-Key', store.key)
        .set('Authorization', `Bearer ${token}`)
        .expect(401);
      expectAuthFailure(response, 'INVALID_ACCESS_TOKEN', 'The access token is not valid.');
    } finally {
      await cleanupAuthStores(prisma, stores);
    }
  });

  it('rejects a tampered customer token payload', async () => {
    const stores: AuthStoreFixture[] = [];
    try {
      const { store, registered } = await customerFixture(stores);
      const parts = (registered.body.accessToken as string).split('.');
      const payload = parts[1] ?? '';
      const changed = `${payload.slice(0, -1)}${payload.endsWith('A') ? 'B' : 'A'}`;
      const token = `${parts[0]}.${changed}.${parts[2]}`;
      const response = await request(app.getHttpServer())
        .get('/v1/customer/me')
        .set('X-Store-Key', store.key)
        .set('Authorization', `Bearer ${token}`)
        .expect(401);
      expectAuthFailure(response, 'INVALID_ACCESS_TOKEN', 'The access token is not valid.');
    } finally {
      await cleanupAuthStores(prisma, stores);
    }
  });

  it('rejects a customer token missing a required claim', async () => {
    const stores: AuthStoreFixture[] = [];
    try {
      const { store } = await customerFixture(stores);
      const token = await signCustomer({
        sid: '0193d5e0-6c48-7c22-84a1-923100000099',
        storeId: store.id,
      });
      const response = await request(app.getHttpServer())
        .get('/v1/customer/me')
        .set('X-Store-Key', store.key)
        .set('Authorization', `Bearer ${token}`)
        .expect(401);
      expectAuthFailure(response, 'INVALID_ACCESS_TOKEN', 'The access token is not valid.');
    } finally {
      await cleanupAuthStores(prisma, stores);
    }
  });

  it('returns ACCESS_TOKEN_EXPIRED for a correctly signed expired token', async () => {
    const stores: AuthStoreFixture[] = [];
    try {
      const { store, registered } = await customerFixture(stores);
      const token = await signCustomer({
        sub: registered.body.customer.id,
        sid: '0193d5e0-6c48-7c22-84a1-923100000099',
        storeId: store.id,
        exp: Math.floor(Date.now() / 1000) - 30,
      });
      const response = await request(app.getHttpServer())
        .get('/v1/customer/me')
        .set('X-Store-Key', store.key)
        .set('Authorization', `Bearer ${token}`)
        .expect(401);
      expectAuthFailure(response, 'ACCESS_TOKEN_EXPIRED', 'The access token has expired.');
    } finally {
      await cleanupAuthStores(prisma, stores);
    }
  });

  it('rejects a token when its customer is disabled after issuance', async () => {
    const stores: AuthStoreFixture[] = [];
    try {
      const { store, registered } = await customerFixture(stores);
      await prisma.customer.update({
        where: { id: registered.body.customer.id },
        data: { status: 'DISABLED' },
      });
      const response = await request(app.getHttpServer())
        .get('/v1/customer/me')
        .set('X-Store-Key', store.key)
        .set('Authorization', `Bearer ${registered.body.accessToken}`)
        .expect(401);
      expectAuthFailure(response, 'INVALID_ACCESS_TOKEN', 'The access token is not valid.');
    } finally {
      await cleanupAuthStores(prisma, stores);
    }
  });

  it('rejects a token whose session has been revoked', async () => {
    const stores: AuthStoreFixture[] = [];
    try {
      const { store, registered } = await customerFixture(stores);
      const claims = JSON.parse(
        Buffer.from(
          (registered.body.accessToken as string).split('.')[1] ?? '',
          'base64url',
        ).toString(),
      ) as { sid: string };
      await prisma.customerSession.update({
        where: { id: claims.sid },
        data: { revokedAt: new Date() },
      });
      const response = await request(app.getHttpServer())
        .get('/v1/customer/me')
        .set('X-Store-Key', store.key)
        .set('Authorization', `Bearer ${registered.body.accessToken}`)
        .expect(401);
      expectAuthFailure(response, 'INVALID_ACCESS_TOKEN', 'The access token is not valid.');
    } finally {
      await cleanupAuthStores(prisma, stores);
    }
  });

  it('rejects a session belonging to another customer in the same store', async () => {
    const stores: AuthStoreFixture[] = [];
    try {
      const { store, registered: first } = await customerFixture(stores);
      const second = await registerCustomer(app, store, { email: uniqueEmail() }).expect(201);
      const secondClaims = JSON.parse(
        Buffer.from(
          (second.body.accessToken as string).split('.')[1] ?? '',
          'base64url',
        ).toString(),
      ) as { sid: string };
      const token = await signCustomer({
        sub: first.body.customer.id,
        sid: secondClaims.sid,
        storeId: store.id,
      });
      const response = await request(app.getHttpServer())
        .get('/v1/customer/me')
        .set('X-Store-Key', store.key)
        .set('Authorization', `Bearer ${token}`)
        .expect(401);
      expectAuthFailure(response, 'INVALID_ACCESS_TOKEN', 'The access token is not valid.');
    } finally {
      await cleanupAuthStores(prisma, stores);
    }
  });

  it('requires an Authorization header even if a token appears in query and cookie', async () => {
    const stores: AuthStoreFixture[] = [];
    try {
      const { store, registered } = await customerFixture(stores);
      const response = await request(app.getHttpServer())
        .get('/v1/customer/me')
        .set('X-Store-Key', store.key)
        .query({ accessToken: registered.body.accessToken })
        .set('Cookie', `accessToken=${registered.body.accessToken}`)
        .expect(401);
      expectAuthFailure(response, 'AUTH_REQUIRED', 'Authentication is required.');
    } finally {
      await cleanupAuthStores(prisma, stores);
    }
  });

  it('rejects duplicate Authorization header values', async () => {
    const stores: AuthStoreFixture[] = [];
    try {
      const { store, registered } = await customerFixture(stores);
      const response = await request(app.getHttpServer())
        .get('/v1/customer/me')
        .set('X-Store-Key', store.key)
        .set({
          Authorization: [
            `Bearer ${registered.body.accessToken}`,
            `Bearer ${registered.body.accessToken}`,
          ],
        } as unknown as Record<string, string>)
        .expect(401);
      expectAuthFailure(response, 'INVALID_ACCESS_TOKEN', 'The access token is not valid.');
    } finally {
      await cleanupAuthStores(prisma, stores);
    }
  });

  it('rejects the Basic authorization scheme', async () => {
    const stores: AuthStoreFixture[] = [];
    try {
      const { store } = await customerFixture(stores);
      const response = await request(app.getHttpServer())
        .get('/v1/customer/me')
        .set('X-Store-Key', store.key)
        .set('Authorization', 'Basic abcdefghijklmnopqrstuvwxyz')
        .expect(401);
      expectAuthFailure(response, 'INVALID_ACCESS_TOKEN', 'The access token is not valid.');
    } finally {
      await cleanupAuthStores(prisma, stores);
    }
  });

  it('accepts a lowercase bearer scheme', async () => {
    const stores: AuthStoreFixture[] = [];
    try {
      const { store, registered } = await customerFixture(stores);
      await request(app.getHttpServer())
        .get('/v1/customer/me')
        .set('X-Store-Key', store.key)
        .set('Authorization', `bearer ${registered.body.accessToken}`)
        .expect(200);
    } finally {
      await cleanupAuthStores(prisma, stores);
    }
  });

  it('returns the store error before validating a valid customer token', async () => {
    const stores: AuthStoreFixture[] = [];
    try {
      const { registered } = await customerFixture(stores);
      const response = await request(app.getHttpServer())
        .get('/v1/customer/me')
        .set('X-Store-Key', `pk_${'a'.repeat(32)}`)
        .set('Authorization', `Bearer ${registered.body.accessToken}`)
        .expect(401);
      expectSharedError(response.body, 'INVALID_STORE_KEY', 'The store key is not valid.');
      expect(response.body.error.requestId).toEqual(expect.any(String));
      expect(response.headers).not.toHaveProperty('www-authenticate');
    } finally {
      await cleanupAuthStores(prisma, stores);
    }
  });

  it('requires a bearer token for a protected route with a valid store key', async () => {
    const stores: AuthStoreFixture[] = [];
    try {
      const store = await createAuthStoreFixture(prisma);
      stores.push(store);
      const response = await request(app.getHttpServer())
        .get('/v1/customer/me')
        .set('X-Store-Key', store.key)
        .expect(401);
      expectAuthFailure(response, 'AUTH_REQUIRED', 'Authentication is required.');
    } finally {
      await cleanupAuthStores(prisma, stores);
    }
  });
});
