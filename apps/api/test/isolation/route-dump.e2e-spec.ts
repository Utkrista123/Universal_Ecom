import {
  THROTTLER_LIMIT,
  THROTTLER_SKIP,
  THROTTLER_TTL,
} from '@nestjs/throttler/dist/throttler.constants.js';
import { afterAll, beforeAll, describe, it } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  CUSTOMER_AUTH_METADATA,
  RouteScope,
} from '../../src/common/tenancy/route-scope.decorators.js';
import { REQUIRED_PERMISSION_METADATA } from '../../src/common/auth/require-permission.decorator.js';
import { discoverRoutes } from './discover-routes.js';

describe('temporary route dump', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    const { createTestApp } = await import('../support/create-test-app.js');
    app = await createTestApp();
  });
  afterAll(async () => {
    const { closeTestApp } = await import('../support/create-test-app.js');
    await closeTestApp(app);
  });

  it('prints discovered routes with scope, auth kind, and throttle metadata', () => {
    for (const route of discoverRoutes(app)) {
      const scope = route.scope ?? 'UNDECLARED';
      const customer =
        Reflect.getMetadata(CUSTOMER_AUTH_METADATA, route.handler) ??
        Reflect.getMetadata(CUSTOMER_AUTH_METADATA, route.controller);
      const permission =
        Reflect.getMetadata(REQUIRED_PERMISSION_METADATA, route.handler) ??
        Reflect.getMetadata(REQUIRED_PERMISSION_METADATA, route.controller);
      const authKind = customer
        ? 'customer'
        : scope === RouteScope.STAFF
          ? 'staff'
          : scope === RouteScope.PLATFORM || permission
            ? 'platform'
            : 'none';
      const names = [
        'default',
        'staffLogin',
        'staffRefresh',
        'staffOther',
        'platformRead',
        'platformWrite',
      ];
      const skipped = names.some(
        (name) =>
          Reflect.getMetadata(THROTTLER_SKIP + name, route.handler) ??
          Reflect.getMetadata(THROTTLER_SKIP + name, route.controller),
      );
      const buckets = names.filter(
        (name) =>
          Reflect.getMetadata(THROTTLER_LIMIT + name, route.handler) !== undefined ||
          Reflect.getMetadata(THROTTLER_TTL + name, route.handler) !== undefined ||
          Reflect.getMetadata(THROTTLER_LIMIT + name, route.controller) !== undefined ||
          Reflect.getMetadata(THROTTLER_TTL + name, route.controller) !== undefined,
      );
      console.log(
        `${route.path} | ${scope} | ${authKind} | ${skipped ? 'SkipThrottle' : buckets.length ? buckets.join(', ') : 'global default only'}`,
      );
    }
  });
});
