import { SetMetadata } from '@nestjs/common';
import type { Permission, PlatformPermission } from './permissions.js';

export const REQUIRED_PERMISSION_METADATA = 'required_permission';

export const RequirePermission = (
  permission: Permission | PlatformPermission,
): MethodDecorator & ClassDecorator => SetMetadata(REQUIRED_PERMISSION_METADATA, permission);
