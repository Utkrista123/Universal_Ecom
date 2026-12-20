import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { RouteScope } from '../../src/common/tenancy/route-scope.decorators.js';
import { discoverRoutes } from './discover-routes.js';

describe('route scope inventory', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    const { createTestApp } = await import('../support/create-test-app.js');
    app = await createTestApp();
  });
  afterAll(async () => {
    const { closeTestApp } = await import('../support/create-test-app.js');
    await closeTestApp(app);
  });

  it('discovers only routes with an explicit route scope', () => {
    const routes = discoverRoutes(app);
    const undeclared = routes
      .filter((route) => route.scope === undefined)
      .map((route) => route.path);

    expect(routes.length).toBeGreaterThan(0);
    expect(undeclared, `Routes without a declared scope: ${undeclared.join(', ')}`).toEqual([]);
    expect(routes.some((route) => route.scope === RouteScope.PLATFORM)).toBe(true);
  });
});
