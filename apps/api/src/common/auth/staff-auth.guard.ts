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
import type { StaffGuardSnapshot } from '../../infra/database/staff-identity.repository.js';

type VerifiedStaffClaims = {
  sub: string;
  sid: string;
  storeId: string | null;
  role: 'OWNER' | 'ADMIN' | 'STAFF' | null;
  platform: boolean;
};

export async function verifyLiveStaffRequest(
  request: Request,
  tokens: AccessTokenService,
  identity: StaffIdentityRepository,
): Promise<{ claims: VerifiedStaffClaims; snapshot: StaffGuardSnapshot }> {
  if (hasDuplicateAuthorizationHeader(request.rawHeaders)) throw invalidToken();
  const parsed = parseBearerHeader(request.headers.authorization);
  if (parsed.kind === 'missing')
    throw new UnauthorizedException('Authentication is required.', { errorCode: 'AUTH_REQUIRED' });
  if (parsed.kind !== 'token') throw invalidToken();
  let claims: VerifiedStaffClaims;
  try {
    claims = await tokens.verifyStaffAccessToken(parsed.token);
  } catch (error) {
    if (error instanceof AccessTokenError && error.reason === 'EXPIRED')
      throw new UnauthorizedException('The access token has expired.', {
        errorCode: 'ACCESS_TOKEN_EXPIRED',
      });
    throw invalidToken();
  }
  const snapshot = await identity.findGuardSnapshot(claims.sid, claims.sub, claims.storeId);
  if (
    !snapshot ||
    snapshot.userId !== claims.sub ||
    snapshot.id !== claims.sid ||
    snapshot.revokedAt !== null ||
    snapshot.expiresAt <= new Date() ||
    snapshot.user.id !== claims.sub ||
    snapshot.user.status !== 'ACTIVE' ||
    snapshot.activeStoreId !== claims.storeId
  )
    throw invalidToken();
  return { claims, snapshot };
}

function invalidToken(): UnauthorizedException {
  return new UnauthorizedException('The access token is not valid.', {
    errorCode: 'INVALID_ACCESS_TOKEN',
  });
}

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
    const { claims, snapshot } = await verifyLiveStaffRequest(request, this.tokens, this.identity);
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
      if (!snapshot.store) throw invalidToken();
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
      } else {
        role = snapshot.user.memberships[0]?.role ?? null;
        if (!role) throw invalidToken();
      }
      this.context.setStore({
        ...snapshot.store,
        settings: snapshot.store.settings ?? {
          contactEmail: null,
          contactPhone: null,
          primaryColor: null,
          logoUrl: null,
          supportedLocales: ['en'],
          flatShippingAmount: 0,
          freeShippingThreshold: null,
          cashOnDeliveryEnabled: false,
        },
      });
      this.requestLogger.assign({ storeSlug: snapshot.store.slug });
    }
    const staffContext = {
      userId: snapshot.user.id,
      sessionId: snapshot.id,
      familyId: snapshot.familyId,
      activeStoreId: snapshot.activeStoreId,
      role,
      isPlatformAdmin: snapshot.user.isPlatformAdmin,
    };
    this.context.setStaff(staffContext);
    (request as Request & { staff?: typeof staffContext }).staff = staffContext;
    this.requestLogger.assign({ userId: snapshot.user.id });
    return true;
  }
}
