import { describe, expect, it, vi } from 'vitest';
import { PermissionGuard } from './permission.guard.js';
import { RouteScope } from '../tenancy/route-scope.decorators.js';

function setup(
  permission?: string,
  staff?: { role: 'OWNER' | 'ADMIN' | 'STAFF' | null; isPlatformAdmin: boolean },
) {
  const reflector = {
    getAllAndOverride: vi.fn((key: string) =>
      key === 'route_scope'
        ? RouteScope.STAFF
        : key === 'required_permission'
          ? permission
          : undefined,
    ),
  };
  const guard = new PermissionGuard(reflector as never);
  const context = {
    getHandler: () => function handler() {},
    getClass: () => class TestController {},
    switchToHttp: () => ({ getRequest: () => ({ staff }) }),
  };
  return { guard, context };
}

describe('PermissionGuard', () => {
  it('denies STAFF routes with missing permission metadata by default', () => {
    const { guard, context } = setup(undefined, { role: 'OWNER', isPlatformAdmin: false });
    expect(() => guard.canActivate(context as never)).toThrowError();
  });

  it('evaluates permission from the live role on request staff context', () => {
    const allowed = setup('catalog.manage', { role: 'STAFF', isPlatformAdmin: false });
    expect(allowed.guard.canActivate(allowed.context as never)).toBe(true);
    const denied = setup('orders.refund', { role: 'STAFF', isPlatformAdmin: false });
    expect(() => denied.guard.canActivate(denied.context as never)).toThrowError();
  });

  it('uses the live platform flag to grant store permissions but never store.create_suspend', () => {
    const platform = setup('orders.refund', { role: null, isPlatformAdmin: true });
    expect(platform.guard.canActivate(platform.context as never)).toBe(true);
    const createStore = setup('store.create_suspend', { role: null, isPlatformAdmin: true });
    expect(() => createStore.guard.canActivate(createStore.context as never)).toThrowError();
    const demoted = setup('orders.refund', { role: 'STAFF', isPlatformAdmin: false });
    expect(() => demoted.guard.canActivate(demoted.context as never)).toThrowError();
  });
});
