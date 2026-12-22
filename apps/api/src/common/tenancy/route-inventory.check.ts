import { Injectable, OnApplicationBootstrap, RequestMethod } from '@nestjs/common';
import type { Type } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import type { InstanceWrapper } from '@nestjs/core/injector/instance-wrapper';
import {
  CUSTOMER_AUTH_METADATA,
  ROUTE_SCOPE_METADATA,
  RouteScope,
  type RouteScope as RouteScopeType,
} from './route-scope.decorators.js';
import { REQUIRED_PERMISSION_METADATA } from '../auth/require-permission.decorator.js';
import { STAFF_PERMISSION_OPTOUT_METADATA } from '../auth/permission.guard.js';

export interface ControllerRoute {
  controller: string;
  method: string;
  path: string;
  scope: RouteScopeType | undefined;
  customerAuth: boolean | 'optional';
  staffPermissionProtected: boolean;
  platformPermissionProtected: boolean;
  requiredPermission?: string;
}

type ControllerType = Type<unknown>;

function pathsFromMetadata(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value) && value.every((path) => typeof path === 'string')) return value;
  return [''];
}

export function listControllerRoutes(
  controllers: readonly ControllerType[],
  scanner: MetadataScanner,
  reflector: Reflector,
  globalPrefix = 'v1',
): ControllerRoute[] {
  const routes: ControllerRoute[] = [];

  for (const controller of controllers) {
    const controllerPath = pathsFromMetadata(Reflect.getMetadata(PATH_METADATA, controller));
    for (const methodName of scanner.getAllMethodNames(controller.prototype)) {
      const handler = Reflect.get(controller.prototype, methodName) as unknown;
      if (typeof handler !== 'function') continue;

      const requestMethod = Reflect.getMetadata(METHOD_METADATA, handler) as
        RequestMethod | undefined;
      if (requestMethod === undefined) continue;

      const methodPath = pathsFromMetadata(Reflect.getMetadata(PATH_METADATA, handler));
      const scope = reflector.getAllAndOverride<RouteScope>(ROUTE_SCOPE_METADATA, [
        handler,
        controller,
      ]);
      for (const base of controllerPath) {
        for (const path of methodPath) {
          const fullPath = ['/', globalPrefix, base, path]
            .filter((segment) => segment !== '')
            .join('/')
            .replace(/\/+/g, '/');
          routes.push({
            controller: controller.name,
            method: methodName,
            path: `${RequestMethod[requestMethod]} ${fullPath}`,
            scope,
            customerAuth:
              reflector.getAllAndOverride<boolean | 'optional'>(CUSTOMER_AUTH_METADATA, [
                handler,
                controller,
              ]) ?? false,
            staffPermissionProtected:
              reflector.getAllAndOverride<string>(REQUIRED_PERMISSION_METADATA, [
                handler,
                controller,
              ]) !== undefined ||
              reflector.getAllAndOverride<string>(STAFF_PERMISSION_OPTOUT_METADATA, [
                handler,
                controller,
              ]) !== undefined,
            platformPermissionProtected:
              reflector.getAllAndOverride<string>(REQUIRED_PERMISSION_METADATA, [
                handler,
                controller,
              ]) !== undefined,
            requiredPermission: reflector.getAllAndOverride<string>(REQUIRED_PERMISSION_METADATA, [
              handler,
              controller,
            ]),
          });
        }
      }
    }
  }

  return routes;
}

export function assertControllerRoutesHaveScopes(routes: readonly ControllerRoute[]): void {
  const invalidCustomerAuth = routes.filter(
    (route) => route.customerAuth && route.scope !== RouteScope.STOREFRONT,
  );
  if (invalidCustomerAuth.length)
    throw new Error(
      `@CustomerAuth() requires @StorefrontRoute():\n${invalidCustomerAuth.map((route) => `${route.controller}.${route.method} (${route.path})`).join('\n')}`,
    );
  const unprotectedStaff = routes.filter(
    (route) => route.scope === RouteScope.STAFF && !route.staffPermissionProtected,
  );
  if (unprotectedStaff.length)
    throw new Error(
      `Every STAFF route requires @RequirePermission or @StaffPermissionOptOut('staff_auth_route'):\n${unprotectedStaff.map((route) => `${route.controller}.${route.method} (${route.path})`).join('\n')}`,
    );
  const unprotectedPlatform = routes.filter(
    (route) =>
      route.scope === RouteScope.PLATFORM &&
      (!route.platformPermissionProtected ||
        (route.requiredPermission !== 'store.create_suspend' &&
          !route.requiredPermission?.startsWith('platform.'))),
  );
  if (unprotectedPlatform.length)
    throw new Error(
      `Every PLATFORM route requires @RequirePermission with store.create_suspend or a platform.* permission:
${unprotectedPlatform.map((route) => `${route.controller}.${route.method} (${route.path})`).join('\n')}`,
    );
  const missing = routes.filter((route) => route.scope === undefined);
  if (missing.length === 0) return;

  const details = missing
    .map((route) => `${route.controller}.${route.method} (${route.path})`)
    .join('\n');
  throw new Error(`Every controller route must declare a route scope:\n${details}`);
}

@Injectable()
export class RouteInventoryCheck implements OnApplicationBootstrap {
  constructor(
    private readonly discovery: DiscoveryService,
    private readonly scanner: MetadataScanner,
    private readonly reflector: Reflector,
  ) {}

  onApplicationBootstrap(): void {
    const controllers = this.discovery
      .getControllers()
      .map((wrapper: InstanceWrapper) => wrapper.metatype)
      .filter((controller): controller is ControllerType => typeof controller === 'function');
    assertControllerRoutesHaveScopes(
      listControllerRoutes(controllers, this.scanner, this.reflector),
    );
  }
}
