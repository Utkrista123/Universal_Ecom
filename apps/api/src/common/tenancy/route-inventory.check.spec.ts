import { Controller, Get } from '@nestjs/common';
import { MetadataScanner, Reflector } from '@nestjs/core';
import { describe, expect, it } from 'vitest';
import { assertControllerRoutesHaveScopes, listControllerRoutes } from './route-inventory.check.js';
import {
  CustomerAuth,
  GlobalRoute,
  RouteScope,
  StorefrontRoute,
  StaffRoute,
} from './route-scope.decorators.js';
import { RequirePermission } from '../auth/require-permission.decorator.js';
import { StaffPermissionOptOut } from '../auth/permission.guard.js';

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

  it('rejects @CustomerAuth() on a non-storefront route and names the route', () => {
    @GlobalRoute()
    @Controller('auth-inventory')
    class InvalidCustomerAuthController {
      @Get('me')
      @CustomerAuth()
      me(): void {}
    }

    expect(() =>
      assertControllerRoutesHaveScopes(
        listControllerRoutes([InvalidCustomerAuthController], scanner, reflector),
      ),
    ).toThrow(/InvalidCustomerAuthController\.me \(GET \/v1\/auth-inventory\/me\)/);
  });

  it('accepts @CustomerAuth() on a storefront route', () => {
    @Controller('auth-inventory')
    class CustomerAuthController {
      @Get('me')
      @StorefrontRoute()
      @CustomerAuth()
      me(): void {}
    }

    expect(() =>
      assertControllerRoutesHaveScopes(
        listControllerRoutes([CustomerAuthController], scanner, reflector),
      ),
    ).not.toThrow();
  });

  it('rejects a STAFF route without a permission or named opt-out', () => {
    @Controller('staff-inventory')
    class MissingStaffPermissionController {
      @Get('unsafe')
      @StaffRoute()
      unsafe(): void {}
    }
    expect(() =>
      assertControllerRoutesHaveScopes(
        listControllerRoutes([MissingStaffPermissionController], scanner, reflector),
      ),
    ).toThrow(/MissingStaffPermissionController\.unsafe/);
  });

  it('accepts STAFF routes with a permission or the auth-route opt-out', () => {
    @Controller('staff-inventory')
    class ProtectedStaffController {
      @Get('catalog')
      @StaffRoute()
      @RequirePermission('catalog.manage')
      catalog(): void {}

      @Get('login')
      @StaffRoute({ allowNoActiveStore: true })
      @StaffPermissionOptOut('staff_auth_route')
      login(): void {}
    }
    expect(() =>
      assertControllerRoutesHaveScopes(
        listControllerRoutes([ProtectedStaffController], scanner, reflector),
      ),
    ).not.toThrow();
  });
});
