import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { PinoLogger } from 'nestjs-pino';
import { TenantContextService } from '../../common/tenancy/tenant-context.js';
import { ROUTE_SCOPE_METADATA, RouteScope } from '../../common/tenancy/route-scope.decorators.js';
import { StoreResolverService } from './store-resolver.service.js';

@Injectable()
export class RouteScopeGuard implements CanActivate {
  private readonly logger = new Logger(RouteScopeGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly resolver: StoreResolverService,
    private readonly tenantContext: TenantContextService,
    private readonly requestLogger: PinoLogger,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') {
      throw new ForbiddenException('This execution context is not allowed.', {
        errorCode: 'FORBIDDEN',
      });
    }

    const handler = context.getHandler();
    const controller = context.getClass();
    const scope = this.reflector.getAllAndOverride<RouteScope>(ROUTE_SCOPE_METADATA, [
      handler,
      controller,
    ]);

    if (!scope) {
      const request = context.switchToHttp().getRequest<Request>();
      const routePath = request.route?.path ?? request.path;
      this.logger.error(
        `Controller route has no scope: ${controller.name}.${handler.name} ${routePath}`,
      );
      throw new ForbiddenException('This route has no declared access scope.', {
        errorCode: 'FORBIDDEN',
      });
    }

    if (scope === RouteScope.GLOBAL) return true;
    if (scope === RouteScope.STAFF) return true;
    if (scope === RouteScope.PLATFORM) {
      throw new UnauthorizedException('Authentication is required.', { errorCode: 'UNAUTHORIZED' });
    }

    const request = context.switchToHttp().getRequest<Request>();
    const keyHeader = request.headers['x-store-key'];
    if (keyHeader === undefined) {
      throw new UnauthorizedException('A valid store key is required.', {
        errorCode: 'STORE_KEY_REQUIRED',
      });
    }
    if (Array.isArray(keyHeader)) {
      if (keyHeader.length !== 1) {
        throw new UnauthorizedException('The store key is not valid.', {
          errorCode: 'INVALID_STORE_KEY',
        });
      }
    }

    const rawKey = Array.isArray(keyHeader) ? keyHeader[0] : keyHeader;
    const resolution = await this.resolver.resolveByKey(rawKey);
    if (resolution.kind === 'invalid') {
      throw new UnauthorizedException('The store key is not valid.', {
        errorCode: 'INVALID_STORE_KEY',
      });
    }
    if (resolution.kind === 'suspended') {
      throw new ForbiddenException('This store is currently unavailable.', {
        errorCode: 'STORE_SUSPENDED',
      });
    }

    this.tenantContext.setStore(resolution.store);
    this.requestLogger.assign({ storeSlug: this.tenantContext.requireStore().slug });
    return true;
  }
}
