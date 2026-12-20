import { describe, expect, it, vi } from 'vitest';
import { PlatformAuthGuard } from './platform-auth.guard.js';
import { AccessTokenError } from './access-token.service.js';
import { ROUTE_SCOPE_METADATA, RouteScope } from '../tenancy/route-scope.decorators.js';
import { CustomerAuthGuard } from './customer-auth.guard.js';
import { StaffAuthGuard } from './staff-auth.guard.js';

function setup(options: { platform?: boolean; storeId?: string | null; tokenError?: Error } = {}) {
  const snapshot = {
    id: 'sid',
    userId: 'uid',
    familyId: 'fid',
    activeStoreId: options.storeId ?? null,
    expiresAt: new Date(Date.now() + 60_000),
    revokedAt: null,
    user: {
      id: 'uid',
      status: 'ACTIVE',
      isPlatformAdmin: options.platform ?? true,
      memberships: [],
    },
    store: null,
  };
  const reflector = { getAllAndOverride: vi.fn(() => RouteScope.PLATFORM) };
  const tokens = {
    verifyStaffAccessToken: vi.fn(async () => {
      if (options.tokenError) throw options.tokenError;
      return {
        sub: 'uid',
        sid: 'sid',
        storeId: options.storeId ?? null,
        role: null,
        platform: true,
      };
    }),
  };
  const identity = { findGuardSnapshot: vi.fn(async () => snapshot) };
  const tenant = { setStaff: vi.fn() };
  const logger = { assign: vi.fn() };
  const guard = new PlatformAuthGuard(
    reflector as never,
    tokens as never,
    identity as never,
    tenant as never,
    logger as never,
  );
  const context = {
    getHandler: () => function route() {},
    getClass: () => class Controller {},
    switchToHttp: () => ({
      getRequest: () => ({
        headers: { authorization: 'Bearer aaa.bbb.cccccccccccccccccccc', 'x-store-key': 'ignored' },
        rawHeaders: ['authorization', 'Bearer aaa.bbb.cccccccccccccccccccc'],
      }),
    }),
  };
  return { guard, context, identity, tenant };
}

describe('PlatformAuthGuard', () => {
  it('accepts a live platform admin with null or active store scope and never sets tenant store', async () => {
    for (const storeId of [null, 'store-id']) {
      const { guard, context, tenant } = setup({ storeId });
      await expect(guard.canActivate(context as never)).resolves.toBe(true);
      expect(tenant.setStaff).toHaveBeenCalled();
    }
  });
  it('rejects non-platform staff after shared live checks', async () => {
    const { guard, context } = setup({ platform: false });
    await expect(guard.canActivate(context as never)).rejects.toMatchObject({
      errorCode: 'FORBIDDEN',
    });
  });
  it('preserves expired and invalid staff bearer errors', async () => {
    const expired = setup({ tokenError: new AccessTokenError('EXPIRED') });
    await expect(expired.guard.canActivate(expired.context as never)).rejects.toMatchObject({
      errorCode: 'ACCESS_TOKEN_EXPIRED',
    });
    const forged = setup({ tokenError: new Error('forged') });
    await expect(forged.guard.canActivate(forged.context as never)).rejects.toMatchObject({
      errorCode: 'INVALID_ACCESS_TOKEN',
    });
  });
  it('keeps CustomerAuthGuard inactive on PLATFORM scope', async () => {
    const verifyCustomerAccessToken = vi.fn();
    const reflector = {
      getAllAndOverride: (key: string) =>
        key === ROUTE_SCOPE_METADATA ? RouteScope.PLATFORM : true,
    };
    const guard = new CustomerAuthGuard(
      reflector as never,
      { verifyCustomerAccessToken } as never,
      {} as never,
      {} as never,
      { assign: vi.fn() } as never,
    );
    const context = {
      getHandler: () => function route() {},
      getClass: () => class Controller {},
      switchToHttp: () => ({ getRequest: () => ({ headers: {}, rawHeaders: [] }) }),
    };
    await expect(guard.canActivate(context as never)).resolves.toBe(true);
    expect(verifyCustomerAccessToken).not.toHaveBeenCalled();
  });
  it('keeps StaffAuthGuard inactive on PLATFORM scope', async () => {
    const verifyStaffAccessToken = vi.fn();
    const reflector = { getAllAndOverride: () => RouteScope.PLATFORM };
    const guard = new StaffAuthGuard(
      reflector as never,
      { verifyStaffAccessToken } as never,
      {} as never,
      {} as never,
      { assign: vi.fn() } as never,
    );
    const context = {
      getHandler: () => function route() {},
      getClass: () => class Controller {},
      switchToHttp: () => ({ getRequest: () => ({ headers: {}, rawHeaders: [] }) }),
    };
    await expect(guard.canActivate(context as never)).resolves.toBe(true);
    expect(verifyStaffAccessToken).not.toHaveBeenCalled();
  });
});
