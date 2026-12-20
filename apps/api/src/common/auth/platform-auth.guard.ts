import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { PinoLogger } from 'nestjs-pino';
import { RouteScope, ROUTE_SCOPE_METADATA } from '../tenancy/route-scope.decorators.js';
import { TenantContextService } from '../tenancy/tenant-context.js';
import { AccessTokenService } from './access-token.service.js';
import { StaffIdentityRepository } from '../../infra/database/staff-identity.repository.js';
import { verifyLiveStaffRequest } from './staff-auth.guard.js';

@Injectable()
export class PlatformAuthGuard implements CanActivate {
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
    if (scope !== RouteScope.PLATFORM) return true;
    const request = execution.switchToHttp().getRequest<Request>();
    const { claims, snapshot } = await verifyLiveStaffRequest(request, this.tokens, this.identity);
    if (!snapshot.user.isPlatformAdmin)
      throw new ForbiddenException('Platform administrator access is required.', {
        errorCode: 'FORBIDDEN',
      });
    const staff = {
      userId: snapshot.user.id,
      sessionId: snapshot.id,
      familyId: snapshot.familyId,
      activeStoreId: snapshot.activeStoreId,
      role: null,
      isPlatformAdmin: true,
    } as const;
    this.context.setStaff(staff);
    (request as Request & { staff?: typeof staff }).staff = staff;
    this.requestLogger.assign({ userId: snapshot.user.id });
    void claims;
    return true;
  }
}
