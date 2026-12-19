import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { PinoLogger } from 'nestjs-pino';
import { AccessTokenError, AccessTokenService } from './access-token.service.js';
import { hasDuplicateAuthorizationHeader, parseBearerHeader } from './bearer.js';
import { StaffIdentityRepository } from '../../infra/database/staff-identity.repository.js';
import {
  ROUTE_SCOPE_METADATA,
  RouteScope,
  STAFF_ROUTE_OPTIONS_METADATA,
  type StaffRouteOptions,
} from '../tenancy/route-scope.decorators.js';
import { TenantContextService } from '../tenancy/tenant-context.js';

@Injectable()
export class StaffAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: AccessTokenService,
    private readonly identity: StaffIdentityRepository,
    private readonly context: TenantContextService,
    private readonly requestLogger: PinoLogger,
  ) {}

  async canActivate(execution: ExecutionContext): Promise<boolean> {
    const scope = this.reflector.getAllAndOverride<RouteScope>(ROUTE_SCOPE_METADATA, [
      execution.getHandler(),
      execution.getClass(),
    ]);
    if (scope !== RouteScope.STAFF) return true;
    const request = execution.switchToHttp().getRequest<Request>();
    if (hasDuplicateAuthorizationHeader(request.rawHeaders)) throw this.invalidToken();
    const parsed = parseBearerHeader(request.headers.authorization);
    if (parsed.kind === 'missing')
      throw new UnauthorizedException('Authentication is required.', {
        errorCode: 'AUTH_REQUIRED',
      });
    if (parsed.kind !== 'token') throw this.invalidToken();
    let claims;
    try {
      claims = await this.tokens.verifyStaffAccessToken(parsed.token);
    } catch (error) {
      if (error instanceof AccessTokenError && error.reason === 'EXPIRED')
        throw new UnauthorizedException('The access token has expired.', {
          errorCode: 'ACCESS_TOKEN_EXPIRED',
        });
      throw this.invalidToken();
    }
    const snapshot = await this.identity.findGuardSnapshot(claims.sid, claims.sub, claims.storeId);
    const now = new Date();
    if (
      !snapshot ||
      snapshot.userId !== claims.sub ||
      snapshot.id !== claims.sid ||
      snapshot.revokedAt !== null ||
      snapshot.expiresAt <= now ||
      snapshot.user.id !== claims.sub ||
      snapshot.user.status !== 'ACTIVE' ||
      snapshot.activeStoreId !== claims.storeId
    )
      throw this.invalidToken();
    const options =
      this.reflector.getAllAndOverride<StaffRouteOptions>(STAFF_ROUTE_OPTIONS_METADATA, [
        execution.getHandler(),
        execution.getClass(),
      ]) ?? {};
    if (claims.storeId === null && !options.allowNoActiveStore)
      throw new ForbiddenException('Select an active store before continuing.', {
        errorCode: 'NO_ACTIVE_STORE',
      });
    let role: 'OWNER' | 'ADMIN' | 'STAFF' | null = null;
    if (claims.storeId !== null && !options.allowNoActiveStore) {
      if (!snapshot.store) throw this.invalidToken();
      if (snapshot.store.status !== 'ACTIVE')
        throw new ForbiddenException('This store is currently unavailable.', {
          errorCode: 'STORE_SUSPENDED',
        });
      if (snapshot.user.isPlatformAdmin) {
        this.requestLogger.info(
          {
            event: 'platform_admin.store_access',
            userId: snapshot.user.id,
            storeId: snapshot.store.id,
          },
          'platform admin accessed a store',
        );
        // TODO(Phase 5d): also write this access to AuditLog when that table exists.
      } else {
        role = snapshot.user.memberships[0]?.role ?? null;
        if (!role) throw this.invalidToken();
      }
      this.context.setStore({
        ...snapshot.store,
        settings: snapshot.store.settings ?? {
          contactEmail: null,
          contactPhone: null,
          primaryColor: null,
          logoUrl: null,
          supportedLocales: ['en'],
        },
      });
      this.requestLogger.assign({ storeSlug: snapshot.store.slug });
    }
    const staffContext = {
      userId: snapshot.user.id,
      sessionId: snapshot.id,
      activeStoreId: snapshot.activeStoreId,
      role,
      isPlatformAdmin: snapshot.user.isPlatformAdmin,
    };
    this.context.setStaff(staffContext);
    (request as Request & { staff?: typeof staffContext }).staff = staffContext;
    this.requestLogger.assign({ userId: snapshot.user.id });
    return true;
  }

  private invalidToken(): UnauthorizedException {
    return new UnauthorizedException('The access token is not valid.', {
      errorCode: 'INVALID_ACCESS_TOKEN',
    });
  }
}
