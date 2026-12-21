import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import { AccessTokenError, AccessTokenService } from './access-token.service.js';
import { CustomerAuthGuard } from './customer-auth.guard.js';
import { TenantContextService } from '../tenancy/tenant-context.js';

const store = {
  id: '0193d5e0-6c48-7c22-84a1-923100000001',
  slug: 't-test',
  name: 'Test',
  status: 'ACTIVE' as const,
  currency: 'NPR',
  timezone: 'Asia/Kathmandu',
  defaultLocale: 'en',
  settings: {
    contactEmail: null,
    contactPhone: null,
    primaryColor: null,
    logoUrl: null,
    supportedLocales: ['en'],
    flatShippingAmount: 0,
    freeShippingThreshold: null,
    cashOnDeliveryEnabled: false,
  },
};
const claims = {
  sub: '0193d5e0-6c48-7c22-84a1-923100000002',
  sid: '0193d5e0-6c48-7c22-84a1-923100000003',
  storeId: store.id,
};

function setup(
  options: {
    header?: unknown;
    rawHeaders?: string[];
    protected?: boolean;
    verify?: () => Promise<typeof claims>;
    session?: object | null;
    customer?: object | null;
  } = {},
) {
  const context = new TenantContextService();
  const assign = vi.fn();
  const reflector = { getAllAndOverride: () => options.protected ?? true } as unknown as Reflector;
  const tokens = {
    verifyCustomerAccessToken: options.verify ?? vi.fn().mockResolvedValue(claims),
  } as unknown as AccessTokenService;
  const db = {
    db: {
      customerSession: {
        findUnique: vi.fn().mockResolvedValue(
          options.session === undefined
            ? {
                id: claims.sid,
                customerId: claims.sub,
                familyId: '0193d5e0-6c48-7c22-84a1-923100000004',
                revokedAt: null,
              }
            : options.session,
        ),
      },
      customer: {
        findUnique: vi
          .fn()
          .mockResolvedValue(
            options.customer === undefined
              ? { id: claims.sub, status: 'ACTIVE' }
              : options.customer,
          ),
      },
    },
  };
  const guard = new CustomerAuthGuard(reflector, tokens, db as never, context, { assign } as never);
  const execution = {
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({
      getRequest: () => ({
        headers: {
          authorization: Object.hasOwn(options, 'header')
            ? options.header
            : 'Bearer abcdefghij.klmnopqrst.uvwxyz1234',
        },
        rawHeaders: options.rawHeaders,
        body: { accessToken: 'abcdefghij.klmnopqrst.uvwxyz1234' },
        query: { accessToken: 'abcdefghij.klmnopqrst.uvwxyz1234' },
        cookies: { accessToken: 'abcdefghij.klmnopqrst.uvwxyz1234' },
      }),
    }),
  } as never;
  return { guard, context, assign, db, execution };
}

async function activate(guard: CustomerAuthGuard, context: TenantContextService, execution: never) {
  return context.runWithContext(() => {
    context.setStore(store);
    return guard.canActivate(execution);
  });
}

describe('CustomerAuthGuard', () => {
  it.each([
    [undefined, 'AUTH_REQUIRED'],
    ['Basic abcdefghij.klmnopqrst.uvwxyz1234', 'INVALID_ACCESS_TOKEN'],
  ] as const)('rejects header %j with %s', async (header, code) => {
    const { guard, context, execution } = setup({ header });
    await expect(activate(guard, context, execution)).rejects.toMatchObject({ errorCode: code });
  });

  it('rejects duplicate raw Authorization fields when normalized headers contain one value', async () => {
    const verify = vi.fn().mockResolvedValue(claims);
    const { guard, context, execution } = setup({
      verify,
      header: 'Bearer abcdefghij.klmnopqrst.uvwxyz1234',
      rawHeaders: [
        'Authorization',
        'Bearer abcdefghij.klmnopqrst.uvwxyz1234',
        'authorization',
        'Bearer abcdefghij.klmnopqrst.uvwxyz1234',
      ],
    });
    await expect(activate(guard, context, execution)).rejects.toMatchObject({
      errorCode: 'INVALID_ACCESS_TOKEN',
    });
    expect(verify).not.toHaveBeenCalled();
  });

  it('maps expired access token to its distinct customer error', async () => {
    const { guard, context, execution } = setup({
      verify: async () => {
        throw new AccessTokenError('EXPIRED');
      },
    });
    await expect(activate(guard, context, execution)).rejects.toMatchObject({
      errorCode: 'ACCESS_TOKEN_EXPIRED',
    });
  });

  it.each(['WRONG_AUDIENCE', 'INVALID'])(
    'maps verification failure %s to one generic invalid-token error',
    async (reason) => {
      const { guard, context, execution } = setup({
        verify: async () => {
          throw new AccessTokenError(reason as 'WRONG_AUDIENCE' | 'INVALID');
        },
      });
      await expect(activate(guard, context, execution)).rejects.toMatchObject({
        errorCode: 'INVALID_ACCESS_TOKEN',
      });
    },
  );

  it.each([
    [
      'store mismatch',
      { ...claims, storeId: '0193d5e0-6c48-7c22-84a1-923100000099' },
      undefined,
      undefined,
    ],
    [
      'revoked session',
      claims,
      { id: claims.sid, customerId: claims.sub, revokedAt: new Date() },
      undefined,
    ],
    ['missing session', claims, null, undefined],
    [
      'session belongs to another customer',
      claims,
      { id: claims.sid, customerId: '0193d5e0-6c48-7c22-84a1-923100000088', revokedAt: null },
      undefined,
    ],
    ['disabled customer', claims, undefined, { id: claims.sub, status: 'DISABLED' }],
  ] as const)('rejects %s as invalid token', async (_name, tokenClaims, session, customer) => {
    const { guard, execution } = setup({ verify: async () => tokenClaims, session, customer });
    const { context } = setup({ verify: async () => tokenClaims, session, customer });
    await expect(activate(guard, context, execution)).rejects.toMatchObject({
      errorCode: 'INVALID_ACCESS_TOKEN',
    });
  });

  it('sets the principal and logger binding for a valid token', async () => {
    const { guard, execution, context, assign } = setup();
    await context.runWithContext(async () => {
      context.setStore(store);
      await expect(guard.canActivate(execution)).resolves.toBe(true);
      expect(context.requireCustomer()).toEqual({
        customerId: claims.sub,
        sessionId: claims.sid,
        familyId: '0193d5e0-6c48-7c22-84a1-923100000004',
      });
      expect(assign).toHaveBeenCalledWith({ customerId: claims.sub });
    });
  });

  it('does not inspect credentials on routes without @CustomerAuth()', async () => {
    const { guard, context, execution } = setup({ protected: false });
    await expect(activate(guard, context, execution)).resolves.toBe(true);
  });
});
