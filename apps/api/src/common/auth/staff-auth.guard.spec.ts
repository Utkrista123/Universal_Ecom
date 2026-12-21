import { describe, expect, it, vi } from 'vitest';
import { StaffAuthGuard } from './staff-auth.guard.js';
import { AccessTokenError } from './access-token.service.js';
import { RouteScope } from '../tenancy/route-scope.decorators.js';
import { TenantContextService } from '../tenancy/tenant-context.js';

const store = {
  id: 'store-id',
  slug: 'store-a',
  name: 'Store A',
  status: 'ACTIVE',
  currency: 'NPR',
  timezone: 'UTC',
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
function harness(
  options: {
    claims?: Record<string, unknown>;
    snapshot?: Record<string, unknown> | null;
    tokenError?: Error;
    allowNoActiveStore?: boolean;
  } = {},
) {
  const metadata = vi.fn((key: string) =>
    key === 'route_scope'
      ? RouteScope.STAFF
      : options.allowNoActiveStore
        ? { allowNoActiveStore: true }
        : {},
  );
  const reflector = { getAllAndOverride: metadata };
  const tokens = {
    verifyStaffAccessToken: options.tokenError
      ? vi.fn().mockRejectedValue(options.tokenError)
      : vi.fn().mockResolvedValue(
          options.claims ?? {
            sub: 'user-id',
            sid: 'session-id',
            storeId: 'store-id',
            role: 'STAFF',
            platform: false,
          },
        ),
  };
  const identity = {
    findGuardSnapshot: vi.fn().mockResolvedValue(
      options.snapshot === undefined
        ? {
            id: 'session-id',
            userId: 'user-id',
            familyId: 'family',
            activeStoreId: 'store-id',
            expiresAt: new Date(Date.now() + 10000),
            revokedAt: null,
            user: {
              id: 'user-id',
              status: 'ACTIVE',
              lockedUntil: null,
              isPlatformAdmin: false,
              memberships: [{ role: 'ADMIN' }],
            },
            store,
          }
        : options.snapshot,
    ),
  };
  const context = new TenantContextService();
  const logger = { assign: vi.fn(), warn: vi.fn() };
  const guard = new StaffAuthGuard(
    reflector as never,
    tokens as never,
    identity as never,
    context,
    logger as never,
  );
  const request = {
    headers: {
      authorization: 'Bearer aaaaaaaaaaaaaaaaaaaa.bbbbbbbbbbbbbbbbbbbb.cccccccccccccccccccc',
    },
    rawHeaders: [
      'Authorization',
      'Bearer aaaaaaaaaaaaaaaaaaaa.bbbbbbbbbbbbbbbbbbbb.cccccccccccccccccccc',
    ],
  };
  const execution = {
    getHandler: () => function handler() {},
    getClass: () => class TestController {},
    getType: () => 'http',
    switchToHttp: () => ({ getRequest: () => request }),
  };
  return { guard, context, identity, logger, tokens, request, execution };
}

describe('StaffAuthGuard', () => {
  it('uses one live repository snapshot, database role, and resolver-shaped store context', async () => {
    const h = harness();
    const staff = await h.context.runWithContext(async () => {
      await h.guard.canActivate(h.execution as never);
      return { staff: h.context.requireStaff(), store: h.context.requireStore() };
    });
    expect(h.identity.findGuardSnapshot).toHaveBeenCalledTimes(1);
    expect(h.identity.findGuardSnapshot).toHaveBeenCalledWith('session-id', 'user-id', 'store-id');
    expect(staff.staff).toMatchObject({ role: 'ADMIN', isPlatformAdmin: false });
    expect(staff.store).toEqual(store);
  });
  it.each([
    ['missing session', null],
    [
      'revoked session',
      {
        id: 'session-id',
        userId: 'user-id',
        activeStoreId: 'store-id',
        expiresAt: new Date(Date.now() + 10000),
        revokedAt: new Date(),
        user: {
          id: 'user-id',
          status: 'ACTIVE',
          lockedUntil: null,
          isPlatformAdmin: false,
          memberships: [{ role: 'STAFF' }],
        },
        store,
      },
    ],
  ])('rejects %s', async (_name, snapshot) => {
    const h = harness({ snapshot: snapshot as never });
    await expect(
      h.context.runWithContext(() => h.guard.canActivate(h.execution as never)),
    ).rejects.toMatchObject({ response: { errorCode: 'INVALID_ACCESS_TOKEN' } });
  });
  it('rejects a session/token active-store mismatch', async () => {
    const h = harness({
      snapshot: {
        id: 'session-id',
        userId: 'user-id',
        activeStoreId: 'another-store',
        expiresAt: new Date(Date.now() + 10000),
        revokedAt: null,
        user: {
          id: 'user-id',
          status: 'ACTIVE',
          lockedUntil: null,
          isPlatformAdmin: false,
          memberships: [{ role: 'STAFF' }],
        },
        store,
      },
    });
    await expect(
      h.context.runWithContext(() => h.guard.canActivate(h.execution as never)),
    ).rejects.toMatchObject({ response: { errorCode: 'INVALID_ACCESS_TOKEN' } });
  });
  it('allows a locked user with an otherwise valid active session', async () => {
    const h = harness({
      snapshot: {
        id: 'session-id',
        userId: 'user-id',
        activeStoreId: 'store-id',
        expiresAt: new Date(Date.now() + 10000),
        revokedAt: null,
        user: {
          id: 'user-id',
          status: 'ACTIVE',
          lockedUntil: new Date(Date.now() + 60_000),
          isPlatformAdmin: false,
          memberships: [{ role: 'STAFF' }],
        },
        store,
      },
    });
    await expect(
      h.context.runWithContext(() => h.guard.canActivate(h.execution as never)),
    ).resolves.toBe(true);
  });
  it('allows a null-store token only when route opts in', async () => {
    const snapshot = {
      id: 'session-id',
      userId: 'user-id',
      activeStoreId: null,
      expiresAt: new Date(Date.now() + 10000),
      revokedAt: null,
      user: {
        id: 'user-id',
        status: 'ACTIVE',
        lockedUntil: null,
        isPlatformAdmin: false,
        memberships: [],
      },
      store: null,
    };
    const claims = {
      sub: 'user-id',
      sid: 'session-id',
      storeId: null,
      role: null,
      platform: false,
    };
    const denied = harness({ claims, snapshot });
    await expect(
      denied.context.runWithContext(() => denied.guard.canActivate(denied.execution as never)),
    ).rejects.toMatchObject({ response: { errorCode: 'NO_ACTIVE_STORE' } });
    const allowed = harness({ claims, snapshot, allowNoActiveStore: true });
    await expect(
      allowed.context.runWithContext(() => allowed.guard.canActivate(allowed.execution as never)),
    ).resolves.toBe(true);
  });
  it('maps expired versus invalid token verification errors', async () => {
    const expired = harness({ tokenError: new AccessTokenError('EXPIRED') });
    await expect(expired.guard.canActivate(expired.execution as never)).rejects.toMatchObject({
      response: { errorCode: 'ACCESS_TOKEN_EXPIRED' },
    });
    const invalid = harness({ tokenError: new AccessTokenError('INVALID') });
    await expect(invalid.guard.canActivate(invalid.execution as never)).rejects.toMatchObject({
      response: { errorCode: 'INVALID_ACCESS_TOKEN' },
    });
  });
});
