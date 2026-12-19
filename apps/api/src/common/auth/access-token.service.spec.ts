import { describe, expect, it } from 'vitest';
import { SignJWT } from 'jose';
import { AppConfigService } from '../../config/config.service.js';
import { AccessTokenError, AccessTokenService } from './access-token.service.js';

const customerSecret = 'customer-secret-for-tests-0123456789';
const staffSecret = 'staff-secret-for-tests-012345678901';
const accessTokenIssuer = 'universal-ecom-api';
const staffAudience = 'staff';
const config = (customer = customerSecret, staff = staffSecret, ttl = 15) =>
  ({
    settings: {
      JWT_ACCESS_SECRET_CUSTOMER: customer,
      JWT_ACCESS_SECRET_STAFF: staff,
      ACCESS_TOKEN_TTL_MINUTES: ttl,
    },
  }) as AppConfigService;

const ids = {
  customer: '0193d5e0-6c48-7c22-84a1-923100000001',
  user: '0193d5e0-6c48-7c22-84a1-923100000002',
  session: '0193d5e0-6c48-7c22-84a1-923100000003',
  store: '0193d5e0-6c48-7c22-84a1-923100000004',
};

async function customToken(
  payload: Record<string, unknown>,
  options: { alg?: 'HS256' | 'HS512'; issuer?: string; audience?: string; expiry?: number } = {},
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT(payload)
    .setProtectedHeader({ alg: options.alg ?? 'HS256', typ: 'JWT' })
    .setIssuer(options.issuer ?? 'universal-ecom-api')
    .setAudience(options.audience ?? 'customer')
    .setIssuedAt(now)
    .setExpirationTime(options.expiry ?? now + 60)
    .sign(new TextEncoder().encode(customerSecret));
}

async function staffTokenWithClaims(payload: Record<string, unknown>): Promise<string> {
  return new SignJWT(payload)
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer(accessTokenIssuer)
    .setAudience(staffAudience)
    .setIssuedAt()
    .setExpirationTime('15m')
    .setJti(ids.user)
    .sign(new TextEncoder().encode(staffSecret));
}

async function rejectedReason(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof AccessTokenError) return error.reason;
    throw error;
  }
  throw new Error('Expected access token verification to reject.');
}

describe('AccessTokenService', () => {
  it.each([
    {
      name: 'non-platform with a store',
      storeId: ids.store,
      role: 'ADMIN' as const,
      platform: false,
    },
    { name: 'non-platform without a store', storeId: null, role: null, platform: false },
    { name: 'platform with a store', storeId: ids.store, role: null, platform: true },
    { name: 'platform without a store', storeId: null, role: null, platform: true },
  ])('round trips staff token: $name', async ({ storeId, role, platform }) => {
    const service = new AccessTokenService(config());
    const signed = await service.signStaffAccessToken({
      userId: ids.user,
      sessionId: ids.session,
      storeId,
      role,
      platform,
    });
    const decoded = await service.verifyStaffAccessToken(signed.token);
    expect(decoded).toMatchObject({
      iss: accessTokenIssuer,
      aud: staffAudience,
      sub: ids.user,
      sid: ids.session,
      storeId,
      role,
      platform,
    });
    expect(Object.keys(decoded).sort()).toEqual(
      ['aud', 'exp', 'iat', 'iss', 'jti', 'platform', 'role', 'sid', 'storeId', 'sub'].sort(),
    );
    expect(
      JSON.parse(Buffer.from(signed.token.split('.')[1]!, 'base64url').toString()),
    ).not.toHaveProperty('typ');
  });

  it.each([
    { label: 'non-platform store without role', storeId: ids.store, role: null, platform: false },
    {
      label: 'non-platform role without store',
      storeId: null,
      role: 'ADMIN' as const,
      platform: false,
    },
    { label: 'platform role without store', storeId: null, role: 'ADMIN' as const, platform: true },
  ])(
    'rejects invalid staff invariant on signing and verification: $label',
    async ({ storeId, role, platform }) => {
      const service = new AccessTokenService(config());
      expect(() =>
        service.signStaffAccessToken({
          userId: ids.user,
          sessionId: ids.session,
          storeId,
          role,
          platform,
        }),
      ).toThrow(expect.objectContaining({ reason: 'INVALID' }));
      const token = await staffTokenWithClaims({
        sub: ids.user,
        sid: ids.session,
        storeId,
        role,
        platform,
      });
      await expect(rejectedReason(service.verifyStaffAccessToken(token))).resolves.toBe(
        'MISSING_CLAIM',
      );
    },
  );

  it('round trips customer and store-scoped staff claims', async () => {
    const service = new AccessTokenService(config());
    const beforeSigning = Date.now();
    const customerToken = (
      await service.signCustomerAccessToken({
        customerId: ids.customer,
        sessionId: ids.session,
        storeId: ids.store,
      })
    ).token;
    expect(customerToken).toBeTruthy();
    const signed = await service.signCustomerAccessToken({
      customerId: ids.customer,
      sessionId: ids.session,
      storeId: ids.store,
    });
    expect(signed.expiresAt.getTime()).toBeGreaterThanOrEqual(beforeSigning + 15 * 60_000 - 1000);
    expect(signed.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 15 * 60_000);
    await expect(service.verifyCustomerAccessToken(customerToken)).resolves.toMatchObject({
      sub: ids.customer,
      sid: ids.session,
      storeId: ids.store,
      aud: 'customer',
    });

    const staffToken = (
      await service.signStaffAccessToken({
        userId: ids.user,
        sessionId: ids.session,
        storeId: ids.store,
        role: 'ADMIN',
        platform: false,
      })
    ).token;
    await expect(service.verifyStaffAccessToken(staffToken)).resolves.toMatchObject({
      sub: ids.user,
      sid: ids.session,
      storeId: ids.store,
      role: 'ADMIN',
      platform: false,
      aud: 'staff',
    });
  });

  it('rejects wrong secrets and keeps audiences separated even when secrets match', async () => {
    const customerService = new AccessTokenService(config());
    const staffService = new AccessTokenService(config(staffSecret, customerSecret));
    const customerToken = (
      await customerService.signCustomerAccessToken({
        customerId: ids.customer,
        sessionId: ids.session,
        storeId: ids.store,
      })
    ).token;
    const staffToken = (
      await customerService.signStaffAccessToken({
        userId: ids.user,
        sessionId: ids.session,
        storeId: ids.store,
        role: 'STAFF',
        platform: false,
      })
    ).token;
    expect(await rejectedReason(staffService.verifyCustomerAccessToken(customerToken))).toBe(
      'INVALID',
    );
    expect(await rejectedReason(staffService.verifyStaffAccessToken(staffToken))).toBe('INVALID');

    const sameSecretService = new AccessTokenService(
      config('same-secret-long-enough-1234', 'same-secret-long-enough-1234'),
    );
    const sameCustomer = (
      await sameSecretService.signCustomerAccessToken({
        customerId: ids.customer,
        sessionId: ids.session,
        storeId: ids.store,
      })
    ).token;
    const sameStaff = (
      await sameSecretService.signStaffAccessToken({
        userId: ids.user,
        sessionId: ids.session,
        storeId: ids.store,
        role: 'OWNER',
        platform: false,
      })
    ).token;
    expect(await rejectedReason(sameSecretService.verifyStaffAccessToken(sameCustomer))).toBe(
      'WRONG_AUDIENCE',
    );
    expect(await rejectedReason(sameSecretService.verifyCustomerAccessToken(sameStaff))).toBe(
      'WRONG_AUDIENCE',
    );
  });

  it('rejects alg none and HS512 tokens', async () => {
    const service = new AccessTokenService(config());
    const noneToken = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${Buffer.from('{}').toString('base64url')}.`;
    expect(await rejectedReason(service.verifyCustomerAccessToken(noneToken))).toBe('INVALID');
    const hs512 = await customToken(
      { sub: ids.customer, sid: ids.session, storeId: ids.store },
      { alg: 'HS512' },
    );
    expect(await rejectedReason(service.verifyCustomerAccessToken(hs512))).toBe('INVALID');
  });

  it('rejects expired, wrong issuer, wrong audience, and tampered tokens', async () => {
    const service = new AccessTokenService(config());
    const claims = { sub: ids.customer, sid: ids.session, storeId: ids.store, jti: ids.user };
    const expired = await customToken(claims, { expiry: Math.floor(Date.now() / 1000) - 30 });
    expect(await rejectedReason(service.verifyCustomerAccessToken(expired))).toBe('EXPIRED');
    const wrongIssuer = await customToken(claims, { issuer: 'wrong-issuer' });
    expect(await rejectedReason(service.verifyCustomerAccessToken(wrongIssuer))).toBe(
      'WRONG_ISSUER',
    );
    const wrongAudience = await customToken(claims, { audience: 'staff' });
    expect(await rejectedReason(service.verifyCustomerAccessToken(wrongAudience))).toBe(
      'WRONG_AUDIENCE',
    );
    const valid = (
      await service.signCustomerAccessToken({
        customerId: ids.customer,
        sessionId: ids.session,
        storeId: ids.store,
      })
    ).token;
    const parts = valid.split('.');
    const payload = parts[1] ?? '';
    const tampered = `${parts[0]}.${payload.slice(0, -1)}${payload.endsWith('A') ? 'B' : 'A'}.${parts[2]}`;
    expect(await rejectedReason(service.verifyCustomerAccessToken(tampered))).toBe('INVALID');
  });

  it('rejects a staff token with an altered payload or wrong signing secret', async () => {
    const service = new AccessTokenService(config());
    const signed = await service.signStaffAccessToken({
      userId: ids.user,
      sessionId: ids.session,
      storeId: ids.store,
      role: 'OWNER',
      platform: false,
    });
    const parts = signed.token.split('.');
    const payload = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString()) as Record<
      string,
      unknown
    >;
    payload.sub = ids.customer;
    const alteredPayload = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const altered = `${parts[0]}.${alteredPayload}.${parts[2]}`;
    expect(await rejectedReason(service.verifyStaffAccessToken(altered))).toBe('INVALID');

    const wrongSecretToken = await new SignJWT({
      sub: ids.user,
      sid: ids.session,
      storeId: ids.store,
      role: 'OWNER',
      platform: false,
    })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setIssuer(accessTokenIssuer)
      .setAudience(staffAudience)
      .setIssuedAt()
      .setExpirationTime('15m')
      .setJti(ids.customer)
      .sign(new TextEncoder().encode(customerSecret));
    expect(await rejectedReason(service.verifyStaffAccessToken(wrongSecretToken))).toBe('INVALID');
  });

  it('rejects missing or unknown claims after signature verification', async () => {
    const service = new AccessTokenService(config());
    const missing = await customToken({ sid: ids.session, storeId: ids.store, jti: ids.user });
    expect(await rejectedReason(service.verifyCustomerAccessToken(missing))).toBe('MISSING_CLAIM');
    const extra = await customToken({
      sub: ids.customer,
      sid: ids.session,
      storeId: ids.store,
      jti: ids.user,
      unexpected: true,
    });
    expect(await rejectedReason(service.verifyCustomerAccessToken(extra))).toBe('MISSING_CLAIM');
  });

  it('rejects a store-scoped staff token without a role', async () => {
    const service = new AccessTokenService(config());
    const claims = {
      sub: ids.user,
      sid: ids.session,
      storeId: ids.store,
      role: null,
      platform: false,
    };
    expect(() =>
      service.signStaffAccessToken({
        userId: ids.user,
        sessionId: ids.session,
        storeId: ids.store,
        role: null,
        platform: false,
      }),
    ).toThrow(expect.objectContaining({ reason: 'INVALID' }));

    const token = await staffTokenWithClaims(claims);
    await expect(service.verifyStaffAccessToken(token)).rejects.toMatchObject({
      reason: 'MISSING_CLAIM',
    });
  });

  it('rejects a platform token carrying a store and role', async () => {
    const service = new AccessTokenService(config());
    const claims = {
      sub: ids.user,
      sid: ids.session,
      storeId: ids.store,
      role: 'ADMIN',
      platform: true,
    };
    expect(() =>
      service.signStaffAccessToken({
        userId: ids.user,
        sessionId: ids.session,
        storeId: ids.store,
        role: 'ADMIN',
        platform: true,
      }),
    ).toThrow(expect.objectContaining({ reason: 'INVALID' }));

    const token = await staffTokenWithClaims(claims);
    await expect(service.verifyStaffAccessToken(token)).rejects.toMatchObject({
      reason: 'MISSING_CLAIM',
    });
  });

  it('never includes a token or signing secret in verification errors', async () => {
    const service = new AccessTokenService(config());
    const token = 'malformed.secret.token';
    try {
      await service.verifyCustomerAccessToken(token);
    } catch (error) {
      expect(error).toBeInstanceOf(AccessTokenError);
      expect((error as Error).message).not.toContain(token);
      expect((error as Error).message).not.toContain(customerSecret);
    }
  });
});
