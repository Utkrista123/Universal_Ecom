import { describe, expect, it, vi } from 'vitest';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { PinoLogger } from 'nestjs-pino';
import { TenantContextService } from '../../common/tenancy/tenant-context.js';
import { RouteScope } from '../../common/tenancy/route-scope.decorators.js';
import type { StoreProfile } from './store-profile.js';
import { generateStoreKey } from './store-key.js';
import type { StoreResolverService } from './store-resolver.service.js';
import type { StoreResolution } from './store-resolver.service.js';
import { RouteScopeGuard } from './route-scope.guard.js';

const store: StoreProfile = {
  id: 'store-id',
  slug: 'store-a',
  name: 'Store A',
  status: 'ACTIVE',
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

function createGuard(
  scope: RouteScope | undefined,
  resolution: StoreResolution = { kind: 'ok', store },
) {
  const reflector = {
    getAllAndOverride: vi.fn().mockReturnValue(scope),
  } as unknown as Reflector;
  const resolver = {
    resolveByKey: vi.fn().mockResolvedValue(resolution),
  } as unknown as StoreResolverService;
  const tenantContext = new TenantContextService();
  const requestLogger = { assign: vi.fn() } as unknown as PinoLogger;
  return {
    guard: new RouteScopeGuard(reflector, resolver, tenantContext, requestLogger),
    resolver,
    tenantContext,
    requestLogger,
  };
}

function executionContext(
  headers: Record<string, string | string[] | undefined> = {},
  type: 'http' | 'rpc' = 'http',
): ExecutionContext {
  const handler = function routeHandler() {};
  class TestController {}
  const request = { headers, path: '/v1/test' };
  return {
    getType: () => type,
    getHandler: () => handler,
    getClass: () => TestController,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

describe('RouteScopeGuard', () => {
  it('denies routes with no scope', async () => {
    const { guard } = createGuard(undefined);

    await expect(guard.canActivate(executionContext())).rejects.toMatchObject({
      errorCode: 'FORBIDDEN',
    });
  });

  it('allows global routes without looking up a key', async () => {
    const { guard, resolver } = createGuard(RouteScope.GLOBAL);

    await expect(guard.canActivate(executionContext())).resolves.toBe(true);
    expect(resolver.resolveByKey).not.toHaveBeenCalled();
  });

  it('sets tenant context and request log binding for a valid storefront key', async () => {
    const key = generateStoreKey().key;
    const { guard, tenantContext, requestLogger } = createGuard(RouteScope.STOREFRONT);

    const resolvedStore = await tenantContext.runWithContext(async () => {
      await guard.canActivate(executionContext({ 'x-store-key': key }));
      return tenantContext.current();
    });

    expect(requestLogger.assign).toHaveBeenCalledWith({ storeSlug: 'store-a' });
    expect(resolvedStore).toEqual(store);
  });

  it('maps a missing store key to STORE_KEY_REQUIRED', async () => {
    const { guard, resolver } = createGuard(RouteScope.STOREFRONT);

    await expect(guard.canActivate(executionContext())).rejects.toMatchObject({
      errorCode: 'STORE_KEY_REQUIRED',
    });
    expect(resolver.resolveByKey).not.toHaveBeenCalled();
  });

  it('rejects an invalid store key before a later customer guard runs', async () => {
    const { guard } = createGuard(RouteScope.STOREFRONT, { kind: 'invalid' });
    const customerGuard = { canActivate: vi.fn().mockResolvedValue(true) };
    await expect(
      guard.canActivate(
        executionContext({
          'x-store-key': 'invalid-key',
          authorization: 'Bearer abcdefghij.klmnopqrst.uvwxyz1234',
        }),
      ),
    ).rejects.toMatchObject({ errorCode: 'INVALID_STORE_KEY' });
    expect(customerGuard.canActivate).not.toHaveBeenCalled();
  });

  it('maps multiple store-key header values to INVALID_STORE_KEY', async () => {
    const { guard, resolver } = createGuard(RouteScope.STOREFRONT);

    await expect(
      guard.canActivate(
        executionContext({ 'x-store-key': [generateStoreKey().key, generateStoreKey().key] }),
      ),
    ).rejects.toMatchObject({ errorCode: 'INVALID_STORE_KEY' });
    expect(resolver.resolveByKey).not.toHaveBeenCalled();
  });

  it('maps an invalid key result to INVALID_STORE_KEY', async () => {
    const { guard } = createGuard(RouteScope.STOREFRONT, { kind: 'invalid' });

    await expect(
      guard.canActivate(executionContext({ 'x-store-key': generateStoreKey().key })),
    ).rejects.toMatchObject({ errorCode: 'INVALID_STORE_KEY' });
  });

  it('maps a suspended store to STORE_SUSPENDED', async () => {
    const { guard } = createGuard(RouteScope.STOREFRONT, { kind: 'suspended' });

    await expect(
      guard.canActivate(executionContext({ 'x-store-key': generateStoreKey().key })),
    ).rejects.toMatchObject({ errorCode: 'STORE_SUSPENDED' });
  });

  it('passes STAFF routes without reading X-Store-Key or resolving a store', async () => {
    const { guard, resolver } = createGuard(RouteScope.STAFF);
    await expect(
      guard.canActivate(executionContext({ 'x-store-key': generateStoreKey().key })),
    ).resolves.toBe(true);
    expect(resolver.resolveByKey).not.toHaveBeenCalled();
  });

  it('passes PLATFORM routes without reading X-Store-Key or resolving a store', async () => {
    const { guard, resolver } = createGuard(RouteScope.PLATFORM);
    await expect(
      guard.canActivate(executionContext({ 'x-store-key': generateStoreKey().key })),
    ).resolves.toBe(true);
    expect(resolver.resolveByKey).not.toHaveBeenCalled();
  });

  it('denies non-HTTP contexts', async () => {
    const { guard, resolver } = createGuard(RouteScope.GLOBAL);

    await expect(guard.canActivate(executionContext({}, 'rpc'))).rejects.toMatchObject({
      errorCode: 'FORBIDDEN',
    });
    expect(resolver.resolveByKey).not.toHaveBeenCalled();
  });
});
