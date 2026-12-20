import { APP_GUARD } from '@nestjs/core';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { describe, expect, it } from 'vitest';
import { CustomerAuthGuard } from './common/auth/customer-auth.guard.js';
import { AppModule } from './app.module.js';
import { RouteScopeGuard } from './modules/stores/route-scope.guard.js';
import { ThrottlerGuard } from '@nestjs/throttler';
import { StaffAuthGuard } from './common/auth/staff-auth.guard.js';
import { PlatformAuthGuard } from './common/auth/platform-auth.guard.js';
import { PermissionGuard } from './common/auth/permission.guard.js';

describe('global guard registration order', () => {
  it('registers throttling, route scope, and customer auth in that order', () => {
    const providers = Reflect.getMetadata(MODULE_METADATA.PROVIDERS, AppModule) as Array<{
      provide: unknown;
      useClass?: unknown;
    }>;
    const guards = providers
      .filter((provider) => provider.provide === APP_GUARD)
      .map((provider) => provider.useClass);
    expect(guards).toEqual([
      ThrottlerGuard,
      RouteScopeGuard,
      CustomerAuthGuard,
      StaffAuthGuard,
      PlatformAuthGuard,
      PermissionGuard,
    ]);
  });
});
