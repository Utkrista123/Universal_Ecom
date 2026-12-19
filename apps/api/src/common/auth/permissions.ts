export const PERMISSIONS = [
  'store.create_suspend',
  'store.settings_payments',
  'staff.manage',
  'catalog.manage',
  'orders.fulfil',
  'orders.refund',
] as const;

export type Permission = (typeof PERMISSIONS)[number];
export type StaffRole = 'OWNER' | 'ADMIN' | 'STAFF';

export const ROLE_PERMISSIONS: Record<StaffRole, readonly Permission[]> = {
  OWNER: [
    'store.settings_payments',
    'staff.manage',
    'catalog.manage',
    'orders.fulfil',
    'orders.refund',
  ],
  ADMIN: [
    'store.settings_payments',
    'staff.manage',
    'catalog.manage',
    'orders.fulfil',
    'orders.refund',
  ],
  STAFF: ['catalog.manage', 'orders.fulfil'],
};

export function getEffectivePermissions(
  role: StaffRole | null,
  isPlatformAdmin: boolean,
): Permission[] {
  if (isPlatformAdmin)
    return PERMISSIONS.filter((permission) => permission !== 'store.create_suspend');
  return role ? [...ROLE_PERMISSIONS[role]] : [];
}
