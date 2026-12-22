import { applyDecorators, SetMetadata } from '@nestjs/common';
import { ApiSecurity } from '@nestjs/swagger';

export enum RouteScope {
  GLOBAL = 'GLOBAL',
  STOREFRONT = 'STOREFRONT',
  STAFF = 'STAFF',
  PLATFORM = 'PLATFORM',
}

export const ROUTE_SCOPE_METADATA = 'route_scope';
export const CUSTOMER_AUTH_METADATA = 'customer_auth';
export const OptionalCustomerAuth = (): MethodDecorator & ClassDecorator =>
  SetMetadata(CUSTOMER_AUTH_METADATA, 'optional');
export const CustomerAuth = (): MethodDecorator & ClassDecorator =>
  SetMetadata(CUSTOMER_AUTH_METADATA, true);

export const GlobalRoute = (): ClassDecorator & MethodDecorator =>
  SetMetadata(ROUTE_SCOPE_METADATA, RouteScope.GLOBAL);

export const StorefrontRoute = (): ClassDecorator & MethodDecorator =>
  applyDecorators(
    SetMetadata(ROUTE_SCOPE_METADATA, RouteScope.STOREFRONT),
    ApiSecurity('StoreKey'),
  );

// Staff access stays closed until staff authentication is implemented in Phase 5.
export const STAFF_ROUTE_OPTIONS_METADATA = 'staff_route_options';
export interface StaffRouteOptions {
  allowNoActiveStore?: boolean;
}
export const StaffRoute = (options: StaffRouteOptions = {}): ClassDecorator & MethodDecorator =>
  applyDecorators(
    SetMetadata(ROUTE_SCOPE_METADATA, RouteScope.STAFF),
    SetMetadata(STAFF_ROUTE_OPTIONS_METADATA, options),
  );

// Platform routes use live staff authentication and platform permissions.
export const PlatformRoute = (): ClassDecorator & MethodDecorator =>
  SetMetadata(ROUTE_SCOPE_METADATA, RouteScope.PLATFORM);
