import { describe, expect, it } from 'vitest';
import {
  getEffectivePermissions,
  PERMISSIONS,
  PLATFORM_PERMISSIONS,
  ROLE_PERMISSIONS,
} from './permissions.js';

describe('staff role permissions', () => {
  const cases = [
    [
      'OWNER',
      [
        'store.settings_payments',
        'staff.manage',
        'catalog.manage',
        'orders.fulfil',
        'orders.refund',
      ],
    ],
    [
      'ADMIN',
      [
        'store.settings_payments',
        'staff.manage',
        'catalog.manage',
        'orders.fulfil',
        'orders.refund',
      ],
    ],
    ['STAFF', ['catalog.manage', 'orders.fulfil']],
  ] as const;

  for (const [role, expected] of cases) {
    it(`maps ${role} to exactly its allowed permissions`, () => {
      expect(ROLE_PERMISSIONS[role]).toEqual(expected);
      for (const permission of PERMISSIONS) {
        expect(ROLE_PERMISSIONS[role].includes(permission)).toBe(
          expected.includes(permission as never),
        );
      }
    });
  }

  it('does not grant store.create_suspend to store roles', () => {
    for (const role of ['OWNER', 'ADMIN', 'STAFF'] as const) {
      expect(ROLE_PERMISSIONS[role]).not.toContain('store.create_suspend');
    }
  });

  it('grants every store permission to platform admins in a store', () => {
    expect(getEffectivePermissions('STAFF', true)).toEqual(
      PERMISSIONS.filter((p) => p !== 'store.create_suspend'),
    );
  });

  it('uses the database role permissions for ordinary users', () => {
    expect(getEffectivePermissions('STAFF', false)).toEqual(ROLE_PERMISSIONS.STAFF);
  });

  it('keeps platform permissions out of every store role and store-scoped platform admin', () => {
    for (const role of ['OWNER', 'ADMIN', 'STAFF'] as const) {
      expect(ROLE_PERMISSIONS[role].some((permission) => permission.startsWith('platform.'))).toBe(
        false,
      );
    }
    const storePermissions = getEffectivePermissions('STAFF', true);
    expect(storePermissions.some((permission) => permission.startsWith('platform.'))).toBe(false);
    expect(storePermissions).not.toContain('store.create_suspend');
    expect(PLATFORM_PERMISSIONS.every((permission) => permission.startsWith('platform.'))).toBe(
      true,
    );
  });
});
