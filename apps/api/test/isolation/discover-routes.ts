import { RequestMethod, type Type } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants.js';
import { DiscoveryService, MetadataScanner, Reflector } from '@nestjs/core';
import type { InstanceWrapper } from '@nestjs/core/injector/instance-wrapper';
import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  ROUTE_SCOPE_METADATA,
  type RouteScope,
} from '../../src/common/tenancy/route-scope.decorators.js';

export interface DiscoveredRoute {
  path: string;
  scope: RouteScope | undefined;
  controller: Type<unknown>;
  handler: object;
}

function normalizePath(path: string): string {
  const normalized = `/${path}`.replace(/\/{2,}/g, '/').replace(/\/+$/, '');
  return normalized || '/';
}

export function discoverRoutes(app: NestExpressApplication): DiscoveredRoute[] {
  const discovery = app.get(DiscoveryService);
  const scanner = app.get(MetadataScanner);
  const reflector = app.get(Reflector);
  const routes: DiscoveredRoute[] = [];

  for (const wrapper of discovery.getControllers() as InstanceWrapper[]) {
    const controller = wrapper.metatype as Type<unknown> | undefined;
    if (typeof controller !== 'function') continue;
    const controllerPath = Reflect.getMetadata(PATH_METADATA, controller) as
      string | string[] | undefined;
    for (const name of scanner.getAllMethodNames(controller.prototype)) {
      const handler = Reflect.get(controller.prototype, name) as unknown;
      if (typeof handler !== 'function') continue;
      const method = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined;
      if (method === undefined) continue;
      const handlerPath = Reflect.getMetadata(PATH_METADATA, handler) as
        string | string[] | undefined;
      for (const base of Array.isArray(controllerPath) ? controllerPath : [controllerPath ?? '']) {
        for (const leaf of Array.isArray(handlerPath) ? handlerPath : [handlerPath ?? '']) {
          routes.push({
            path: `${RequestMethod[method]} ${normalizePath(`v1/${base}/${leaf}`)}`,
            scope: reflector.getAllAndOverride<RouteScope>(ROUTE_SCOPE_METADATA, [
              handler,
              controller,
            ]),
            controller,
            handler,
          });
        }
      }
    }
  }
  return routes;
}
