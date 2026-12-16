import { Controller, Get } from '@nestjs/common';
import { MetadataScanner, Reflector } from '@nestjs/core';
import { describe, expect, it } from 'vitest';
import { assertControllerRoutesHaveScopes, listControllerRoutes } from './route-inventory.check.js';
import { GlobalRoute, RouteScope, StorefrontRoute } from './route-scope.decorators.js';

describe('route inventory check', () => {
  const scanner = new MetadataScanner();
  const reflector = new Reflector();

  it('names the controller, method, and HTTP path for an undeclared route', () => {
    @Controller('unscoped')
    class UnscopedController {
      @Get(':id')
      getById(): void {}
    }

    const routes = listControllerRoutes([UnscopedController], scanner, reflector);

    expect(() => assertControllerRoutesHaveScopes(routes)).toThrow(
      /UnscopedController\.getById \(GET \/v1\/unscoped\/:id\)/,
    );
  });

  it('accepts routes with a class scope and handler scopes overriding it', () => {
    @GlobalRoute()
    @Controller('scoped')
    class ScopedController {
      @Get('global')
      global(): void {}

      @Get('storefront')
      @StorefrontRoute()
      storefront(): void {}
    }

    const routes = listControllerRoutes([ScopedController], scanner, reflector);

    expect(() => assertControllerRoutesHaveScopes(routes)).not.toThrow();
    expect(routes.map((route) => route.scope)).toEqual([RouteScope.GLOBAL, RouteScope.STOREFRONT]);
  });
});
