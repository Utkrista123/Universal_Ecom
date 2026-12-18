import type { Type } from '@nestjs/common';
import { DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import type { InstanceWrapper } from '@nestjs/core/injector/instance-wrapper';
import { describe, expect, it } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { RouteScope } from '../../src/common/tenancy/route-scope.decorators.js';
import { listControllerRoutes } from '../../src/common/tenancy/route-inventory.check.js';
import { closeTestApp, createTestApp } from '../support/create-test-app.js';
import { TestSupportModule } from '../support/test-support.module.js';
import { routeIsolationCases } from './route-isolation-cases.js';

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
  it('registers every real storefront route', async () => {
    const app = await createTestApp();
    try {
      const registered = new Set(Object.keys(routeIsolationCases).map(normalizeRouteKey));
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
      await closeTestApp(app);
    }
  });

  it('has no stale registry entries when test-only routes are loaded', async () => {
    const app = await createTestApp({ imports: [TestSupportModule] });
    try {
      const discovered = new Set(storefrontRoutes(app).map(normalizeRouteKey));
      const stale = Object.keys(routeIsolationCases).filter(
        (route) => !discovered.has(normalizeRouteKey(route)),
      );
      expect(stale, `Stale route isolation registry entries: ${stale.join(', ')}`).toEqual([]);
    } finally {
      await closeTestApp(app);
    }
  });
});
