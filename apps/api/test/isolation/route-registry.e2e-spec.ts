import type { Type } from '@nestjs/common';
import { DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import type { InstanceWrapper } from '@nestjs/core/injector/instance-wrapper';
import { describe, expect, it } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { RouteScope } from '../../src/common/tenancy/route-scope.decorators.js';
import { listControllerRoutes } from '../../src/common/tenancy/route-inventory.check.js';
import { REQUIRED_PERMISSION_METADATA } from '../../src/common/auth/require-permission.decorator.js';
import { TestSupportModule } from '../support/test-support.module.js';
import {
  allRouteIsolationCases,
  platformRouteIsolationCases,
  staffCatalogRouteIsolationCases,
  staffOrdersRouteIsolationCases,
} from './route-isolation-cases.js';
import { ROUTE_GROUPS } from './auth-expectations.js';
import { discoverRoutes } from './discover-routes.js';

function normalizeRouteKey(route: string): string {
  const normalized = route.replace(/\/+$/, '');
  return normalized || '/';
}

function storefrontRoutes(app: NestExpressApplication): string[] {
  const discovery = app.get(DiscoveryService);
  const controllers = discovery
    .getControllers()
    .map((wrapper: InstanceWrapper) => wrapper.metatype)
    .filter((controller): controller is Type<unknown> => typeof controller === 'function');
  return listControllerRoutes(controllers, app.get(MetadataScanner), app.get(Reflector))
    .filter((route) => route.scope === RouteScope.STOREFRONT)
    .map((route) => route.path);
}

describe('storefront route isolation registry', () => {
  const oldEnvironment = new Map<string, string | undefined>();

  async function openApp(withTestSupport = false): Promise<NestExpressApplication> {
    for (const [key, value] of Object.entries({
      LOGIN_MAX_FAILED_ATTEMPTS: '1000',
      AUTH_RATE_LIMIT_MAX: '100000',
      RATE_LIMIT_MAX: '100000',
    })) {
      if (!oldEnvironment.has(key)) oldEnvironment.set(key, process.env[key]);
      process.env[key] = value;
    }
    const { createTestApp } = await import('../support/create-test-app.js');
    return createTestApp(withTestSupport ? { imports: [TestSupportModule] } : {});
  }

  async function closeApp(app: NestExpressApplication): Promise<void> {
    const { closeTestApp } = await import('../support/create-test-app.js');
    await closeTestApp(app);
    for (const [key, value] of oldEnvironment) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }

  it('registers every real storefront route', async () => {
    const app = await openApp();
    try {
      const registered = new Set(Object.keys(allRouteIsolationCases).map(normalizeRouteKey));
      const missing = storefrontRoutes(app).filter(
        (route) => !registered.has(normalizeRouteKey(route)),
      );
      expect(
        missing,
        missing
          .map((route) => `Add route ${route} to test/isolation/route-isolation-cases.ts`)
          .join('\n'),
      ).toEqual([]);
    } finally {
      await closeApp(app);
    }
  });

  it('matches auth expectation route groups and declared scopes to discovered routes', async () => {
    const app = await openApp();
    try {
      const discovered = discoverRoutes(app);
      const discoveredKeys = new Set(discovered.map((route) => route.path.replace(/\/+$/, '')));
      const declaredKeys = new Set(
        Object.entries(ROUTE_GROUPS)
          .filter(([, group]) => !group.startsWith('test-'))
          .map(([route]) => route.replace(/\/+$/, '')),
      );
      const missingDeclarations = [...discoveredKeys].filter((route) => !declaredKeys.has(route));
      const missingRoutes = [...declaredKeys].filter((route) => !discoveredKeys.has(route));
      expect(
        { missingDeclarations, missingRoutes },
        `Route group registry mismatch. Missing declarations: ${missingDeclarations.join(', ') || '(none)'}. Missing routes: ${missingRoutes.join(', ') || '(none)'}.`,
      ).toEqual({ missingDeclarations: [], missingRoutes: [] });

      const expectedScope = (group: string): RouteScope =>
        group.startsWith('storefront-')
          ? RouteScope.STOREFRONT
          : group.startsWith('staff-')
            ? RouteScope.STAFF
            : group.startsWith('test-staff-')
              ? RouteScope.STAFF
              : group === 'platform'
                ? RouteScope.PLATFORM
                : RouteScope.GLOBAL;
      const scopeMismatches = discovered.flatMap((route) => {
        const group = ROUTE_GROUPS[route.path];
        return group && route.scope !== expectedScope(group)
          ? [`${route.path}: expected ${expectedScope(group)}, got ${route.scope ?? 'UNDECLARED'}`]
          : [];
      });
      expect(scopeMismatches, `Route scope mismatches: ${scopeMismatches.join('; ')}`).toEqual([]);
    } finally {
      await closeApp(app);
    }
  });

  it('registers every PLATFORM route in the platform isolation inventory', async () => {
    const app = await openApp();
    try {
      const discovery = app.get(DiscoveryService);
      const controllers = discovery
        .getControllers()
        .map((wrapper: InstanceWrapper) => wrapper.metatype)
        .filter((controller): controller is Type<unknown> => typeof controller === 'function');
      const platformRoutes = listControllerRoutes(
        controllers,
        app.get(MetadataScanner),
        app.get(Reflector),
      )
        .filter((route) => route.scope === RouteScope.PLATFORM)
        .map((route) => route.path)
        .sort();
      expect(platformRoutes).toEqual([...platformRouteIsolationCases].sort());
    } finally {
      await closeApp(app);
    }
  });

  it('registers every staff catalog route in the tenant isolation inventory', async () => {
    const app = await openApp();
    try {
      const discovery = app.get(DiscoveryService);
      const controllers = discovery
        .getControllers()
        .map((wrapper: InstanceWrapper) => wrapper.metatype)
        .filter((controller): controller is Type<unknown> => typeof controller === 'function');
      const catalogRoutes = listControllerRoutes(
        controllers,
        app.get(MetadataScanner),
        app.get(Reflector),
      )
        .filter(
          (route) => route.scope === RouteScope.STAFF && route.path.includes('/staff/catalog/'),
        )
        .map((route) => route.path)
        .sort();
      expect(catalogRoutes).toEqual([...staffCatalogRouteIsolationCases].sort());
    } finally {
      await closeApp(app);
    }
  });

  it('registers all staff order routes with orders.fulfil permission', async () => {
    const app = await openApp();
    try {
      const routes = discoverRoutes(app).filter((r) => r.path.includes('/v1/staff/orders'));
      expect(routes.map((r) => r.path).sort()).toEqual([...staffOrdersRouteIsolationCases].sort());
      for (const route of routes) {
        expect(route.scope).toBe(RouteScope.STAFF);
        expect(
          Reflect.getMetadata(REQUIRED_PERMISSION_METADATA, route.handler) ??
            Reflect.getMetadata(REQUIRED_PERMISSION_METADATA, route.controller),
        ).toBe('orders.fulfil');
      }
    } finally {
      await closeApp(app);
    }
  });

  it('has no stale registry entries when test-only routes are loaded', async () => {
    const app = await openApp(true);
    try {
      const discovered = new Set(storefrontRoutes(app).map(normalizeRouteKey));
      const stale = Object.keys(allRouteIsolationCases).filter(
        (route) => !discovered.has(normalizeRouteKey(route)),
      );
      expect(stale, `Stale route isolation registry entries: ${stale.join(', ')}`).toEqual([]);
    } finally {
      await closeApp(app);
    }
  });

  it('keeps test routes and the staff example out of the production app', async () => {
    const app = await openApp();
    try {
      const routes = discoverRoutes(app).map((route) => route.path);
      expect(routes.filter((route) => route.startsWith('/v1/_test'))).toEqual([]);
      expect(routes).not.toContain('GET /v1/staff/example');
    } finally {
      await closeApp(app);
    }
  });

  it('keeps customer authentication metadata and registry auth modes in sync', async () => {
    const app = await openApp();
    try {
      const discovery = app.get(DiscoveryService);
      const controllers = discovery
        .getControllers()
        .map((wrapper: InstanceWrapper) => wrapper.metatype)
        .filter((controller): controller is Type<unknown> => typeof controller === 'function');
      const routes = listControllerRoutes(
        controllers,
        app.get(MetadataScanner),
        app.get(Reflector),
      );
      const optional = routes
        .filter((route) => route.customerAuth === 'optional')
        .map((route) => normalizeRouteKey(route.path));
      expect(optional.sort()).toEqual(
        Object.entries(allRouteIsolationCases)
          .filter(([, entry]) => entry.auth === 'optional')
          .map(([path]) => path)
          .sort(),
      );
      const discoveredCustomerRoutes = new Set(
        routes
          .filter((route) => route.customerAuth === true)
          .map((route) => normalizeRouteKey(route.path)),
      );
      const registeredCustomerRoutes = Object.entries(allRouteIsolationCases)
        .filter(([, entry]) => 'auth' in entry && entry.auth === 'customer')
        .map(([route]) => normalizeRouteKey(route));

      expect([...discoveredCustomerRoutes].sort()).toEqual([...registeredCustomerRoutes].sort());
    } finally {
      await closeApp(app);
    }
  });

  it('registers the staff example route with STAFF scope and catalog.manage metadata', async () => {
    const app = await openApp(true);
    try {
      const discovery = app.get(DiscoveryService);
      const controllers = discovery
        .getControllers()
        .map((wrapper: InstanceWrapper) => wrapper.metatype)
        .filter((controller): controller is Type<unknown> => typeof controller === 'function');
      const routes = listControllerRoutes(
        controllers,
        app.get(MetadataScanner),
        app.get(Reflector),
      );
      const route = routes.find((entry) => entry.path === 'GET /v1/staff/example');
      expect(route).toMatchObject({ scope: RouteScope.STAFF, staffPermissionProtected: true });
      const controller = controllers.find((entry) => entry.name === 'TestStaffExampleController');
      expect(controller).toBeDefined();
      const handler = controller?.prototype.example;
      expect(app.get(Reflector).get(REQUIRED_PERMISSION_METADATA, handler)).toBe('catalog.manage');
    } finally {
      await closeApp(app);
    }
  });
});
