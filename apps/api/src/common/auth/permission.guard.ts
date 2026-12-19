import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { SetMetadata } from '@nestjs/common';
import { REQUIRED_PERMISSION_METADATA } from './require-permission.decorator.js';
import { getEffectivePermissions, type Permission } from './permissions.js';
import { ROUTE_SCOPE_METADATA, RouteScope } from '../tenancy/route-scope.decorators.js';

export const STAFF_PERMISSION_OPTOUT_METADATA = 'staff_permission_opt_out';
export const StaffPermissionOptOut = (
  reason: 'staff_auth_route',
): MethodDecorator & ClassDecorator => SetMetadata(STAFF_PERMISSION_OPTOUT_METADATA, reason);

@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}
  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    if (
      this.reflector.getAllAndOverride<RouteScope>(ROUTE_SCOPE_METADATA, targets) !==
      RouteScope.STAFF
    )
      return true;
    const permission = this.reflector.getAllAndOverride<Permission>(
      REQUIRED_PERMISSION_METADATA,
      targets,
    );
    const optOut = this.reflector.getAllAndOverride<string>(
      STAFF_PERMISSION_OPTOUT_METADATA,
      targets,
    );
    if (!permission && optOut === 'staff_auth_route') return true;
    const staff = context
      .switchToHttp()
      .getRequest<{
        staff?: { role: 'OWNER' | 'ADMIN' | 'STAFF' | null; isPlatformAdmin: boolean };
      }>().staff;
    if (
      !permission ||
      !staff ||
      !getEffectivePermissions(staff.role, staff.isPlatformAdmin).includes(permission)
    ) {
      throw new ForbiddenException('You do not have permission to perform this action.', {
        errorCode: 'FORBIDDEN',
      });
    }
    return true;
  }
}
