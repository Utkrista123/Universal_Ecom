import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { PinoLogger } from 'nestjs-pino';
import { AccessTokenError, AccessTokenService } from './access-token.service.js';
import { hasDuplicateAuthorizationHeader, parseBearerHeader } from './bearer.js';
import { TenantDbService } from '../../infra/database/tenant-db.service.js';
import {
  CUSTOMER_AUTH_METADATA,
  ROUTE_SCOPE_METADATA,
  RouteScope,
} from '../tenancy/route-scope.decorators.js';
import { TenantContextService } from '../tenancy/tenant-context.js';

@Injectable()
export class CustomerAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: AccessTokenService,
    private readonly tenantDb: TenantDbService,
    private readonly context: TenantContextService,
    private readonly requestLogger: PinoLogger,
  ) {}

  async canActivate(execution: ExecutionContext): Promise<boolean> {
    if (
      this.reflector.getAllAndOverride<RouteScope>(ROUTE_SCOPE_METADATA, [
        execution.getHandler(),
        execution.getClass(),
      ]) === RouteScope.PLATFORM
    )
      return true;
    const mode = this.reflector.getAllAndOverride<boolean | 'optional'>(CUSTOMER_AUTH_METADATA, [
      execution.getHandler(),
      execution.getClass(),
    ]);
    if (!mode) return true;
    const request = execution.switchToHttp().getRequest<Request>();
    // Node keeps only one duplicate Authorization value in headers; rawHeaders preserves each field.
    if (hasDuplicateAuthorizationHeader(request.rawHeaders)) throw this.invalidToken();
    const parsed = parseBearerHeader(request.headers.authorization);
    if (mode === 'optional' && parsed.kind === 'missing') return true;
    if (parsed.kind === 'missing')
      throw new UnauthorizedException('Authentication is required.', {
        errorCode: 'AUTH_REQUIRED',
      });
    if (parsed.kind !== 'token') throw this.invalidToken();

    let claims;
    try {
      claims = await this.tokens.verifyCustomerAccessToken(parsed.token);
    } catch (error) {
      if (error instanceof AccessTokenError && error.reason === 'EXPIRED') {
        throw new UnauthorizedException('The access token has expired.', {
          errorCode: 'ACCESS_TOKEN_EXPIRED',
        });
      }
      throw this.invalidToken();
    }

    const store = this.context.requireStore();
    if (claims.storeId !== store.id) throw this.invalidToken();
    const session = await this.tenantDb.db.customerSession.findUnique({
      where: { id: claims.sid },
    });
    if (!session || session.customerId !== claims.sub || session.revokedAt !== null)
      throw this.invalidToken();
    const customer = await this.tenantDb.db.customer.findUnique({ where: { id: claims.sub } });
    if (!customer || customer.status !== 'ACTIVE') throw this.invalidToken();
    this.context.setCustomer({
      customerId: customer.id,
      sessionId: session.id,
      familyId: session.familyId,
    });
    this.requestLogger.assign({ customerId: customer.id });
    return true;
  }

  private invalidToken(): UnauthorizedException {
    return new UnauthorizedException('The access token is not valid.', {
      errorCode: 'INVALID_ACCESS_TOKEN',
    });
  }
}
