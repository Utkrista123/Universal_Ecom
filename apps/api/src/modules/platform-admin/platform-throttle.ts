import { normalizeIp } from '@nestjs/throttler';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROUTE_SCOPE_METADATA, RouteScope } from '../../common/tenancy/route-scope.decorators.js';

export function platformIpTracker(request: {
  ip?: unknown;
  socket?: { remoteAddress?: string };
}): string {
  return normalizeIp(
    typeof request.ip === 'string' ? request.ip : (request.socket?.remoteAddress ?? 'unknown'),
  );
}

export function appliesPlatformThrottle(
  context: ExecutionContext,
  group: 'read' | 'write',
): boolean {
  const reflector = new Reflector();
  const platform =
    reflector.getAllAndOverride<RouteScope>(ROUTE_SCOPE_METADATA, [
      context.getHandler(),
      context.getClass(),
    ]) === RouteScope.PLATFORM;
  const method = context.switchToHttp().getRequest<{ method?: string }>().method;
  return platform && (group === 'read' ? method === 'GET' : method !== 'GET');
}

export function isPlatformThrottleRoute(context: ExecutionContext): boolean {
  const reflector = new Reflector();
  return (
    reflector.getAllAndOverride<RouteScope>(ROUTE_SCOPE_METADATA, [
      context.getHandler(),
      context.getClass(),
    ]) === RouteScope.PLATFORM
  );
}
