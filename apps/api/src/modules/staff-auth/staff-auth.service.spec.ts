import { UnauthorizedException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StaffAuthService } from './staff-auth.service.js';
import { StaffIdentityRepository } from '../../infra/database/staff-identity.repository.js';
import { PasswordService } from '../../common/auth/password.service.js';
import { StaffSessionService } from '../../common/auth/staff-session.service.js';
import { TenantContextService } from '../../common/tenancy/tenant-context.js';
import { AppConfigService } from '../../config/config.service.js';

const userId = '0193d5e0-6c48-7c22-84a1-923100000002';
const storeId = '0193d5e0-6c48-7c22-84a1-923100000004';
const identityBase = {
  id: userId,
  email: 'staff@example.test',
  passwordHash: 'hash',
  name: 'Staff Person',
  status: 'ACTIVE',
  isPlatformAdmin: false,
  failedLoginCount: 0,
  lockedUntil: null,
  memberships: [
    {
      storeId,
      role: 'OWNER',
      store: { id: storeId, slug: 'alpha', name: 'Alpha', status: 'ACTIVE' },
    },
  ],
};

describe('StaffAuthService', () => {
  const identity = {
    findLoginIdentityByEmail: vi.fn(),
    recordLoginFailure: vi.fn(),
    resetLoginFailures: vi.fn(),
    findMemberships: vi.fn(),
    findAuthProfileById: vi.fn(),
    findStoreSummaryById: vi.fn(),
    findMembershipRole: vi.fn(),
  };
  const passwords = { verifyOrDummy: vi.fn() };
  const sessions = {
    create: vi.fn(),
    rotate: vi.fn(),
    revokeFamily: vi.fn(),
    switchStore: vi.fn(),
  };
  const tenant = { requireStaff: vi.fn() };
  let service: StaffAuthService;

  beforeEach(() => {
    vi.clearAllMocks();
    identity.findLoginIdentityByEmail.mockResolvedValue(identityBase);
    identity.findMemberships.mockResolvedValue(identityBase.memberships);
    identity.findMembershipRole.mockResolvedValue('OWNER');
    passwords.verifyOrDummy.mockResolvedValue(true);
    sessions.create.mockResolvedValue({
      tokenType: 'Bearer',
      accessToken: 'access',
      accessTokenExpiresAt: '2026-01-01T00:00:00.000Z',
      refreshToken: 'refresh',
      refreshTokenExpiresAt: '2026-02-01T00:00:00.000Z',
    });
    service = new StaffAuthService(
      identity as unknown as StaffIdentityRepository,
      passwords as unknown as PasswordService,
      sessions as unknown as StaffSessionService,
      tenant as unknown as TenantContextService,
      {
        settings: { STAFF_LOGIN_MAX_FAILED_ATTEMPTS: 5, STAFF_LOGIN_LOCK_MINUTES: 1 },
      } as AppConfigService,
    );
  });

  it('returns session credentials, memberships and selects one active membership', async () => {
    const result = await service.login(' STAFF@example.test ', 'password');
    expect(identity.findLoginIdentityByEmail).toHaveBeenCalledWith('staff@example.test');
    expect(passwords.verifyOrDummy).toHaveBeenCalledWith('hash', 'password');
    expect(identity.resetLoginFailures).toHaveBeenCalledWith(userId);
    expect(sessions.create).toHaveBeenCalledWith(userId, storeId);
    expect(result).toMatchObject({
      activeStoreId: storeId,
      memberships: [{ storeStatus: 'ACTIVE' }],
    });
  });

  it.each(['missing', 'disabled', 'locked', 'bad-password'] as const)(
    'uses generic invalid credentials and dummy verification for %s',
    async (failure) => {
      if (failure === 'missing') identity.findLoginIdentityByEmail.mockResolvedValue(null);
      if (failure === 'disabled')
        identity.findLoginIdentityByEmail.mockResolvedValue({
          ...identityBase,
          status: 'DISABLED',
        });
      if (failure === 'locked')
        identity.findLoginIdentityByEmail.mockResolvedValue({
          ...identityBase,
          lockedUntil: new Date(Date.now() + 60_000),
        });
      if (failure === 'bad-password') passwords.verifyOrDummy.mockResolvedValue(false);
      await expect(service.login('staff@example.test', 'password')).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      if (failure !== 'bad-password')
        expect(passwords.verifyOrDummy).toHaveBeenCalledWith(null, 'password');
      if (failure === 'bad-password')
        expect(identity.recordLoginFailure).toHaveBeenCalledWith(userId, expect.any(Date), 5, 1);
      else expect(identity.recordLoginFailure).not.toHaveBeenCalled();
    },
  );

  it('auto-selects only one ACTIVE membership and otherwise keeps the session unscoped', async () => {
    identity.findLoginIdentityByEmail.mockResolvedValue({
      ...identityBase,
      memberships: [
        {
          storeId,
          role: 'OWNER',
          store: { id: storeId, slug: 'alpha', name: 'Alpha', status: 'SUSPENDED' },
        },
        {
          storeId: '0193d5e0-6c48-7c22-84a1-923100000005',
          role: 'ADMIN',
          store: {
            id: '0193d5e0-6c48-7c22-84a1-923100000005',
            slug: 'beta',
            name: 'Beta',
            status: 'ACTIVE',
          },
        },
      ],
    });
    const result = await service.login('staff@example.test', 'password');
    expect(sessions.create).toHaveBeenCalledWith(userId, null);
    expect(result.activeStoreId).toBeNull();
  });

  it('allows platform admins without memberships to log in without a store', async () => {
    identity.findLoginIdentityByEmail.mockResolvedValue({
      ...identityBase,
      isPlatformAdmin: true,
      memberships: [],
    });
    const result = await service.login('staff@example.test', 'password');
    expect(sessions.create).toHaveBeenCalledWith(userId, null);
    expect(result.activeStoreId).toBeNull();
  });

  it('delegates refresh and logout without leaking token values', async () => {
    await service.refresh('refresh');
    await service.logout('refresh');
    expect(sessions.rotate).toHaveBeenCalledWith('refresh');
    expect(sessions.revokeFamily).toHaveBeenCalledWith('refresh');
  });

  it('reports live membership role and permissions on an allow-no-store auth route', async () => {
    tenant.requireStaff.mockReturnValue({
      userId,
      sessionId: 'sid',
      activeStoreId: storeId,
      role: null,
      isPlatformAdmin: false,
    });
    identity.findAuthProfileById.mockResolvedValue({
      id: userId,
      email: 'staff@example.test',
      name: 'Staff Person',
      isPlatformAdmin: false,
    });
    identity.findMemberships.mockResolvedValue(identityBase.memberships);
    identity.findStoreSummaryById.mockResolvedValue({
      id: storeId,
      slug: 'alpha',
      name: 'Alpha',
      status: 'ACTIVE',
    });
    const result = await service.me();
    expect(identity.findMembershipRole).toHaveBeenCalledWith(userId, storeId);
    expect(result).toMatchObject({
      activeStore: { id: storeId },
      role: 'OWNER',
      permissions: expect.arrayContaining(['orders.refund']),
    });
  });

  it('returns no role or permissions when there is no active store', async () => {
    tenant.requireStaff.mockReturnValue({
      userId,
      sessionId: 'sid',
      activeStoreId: null,
      role: null,
      isPlatformAdmin: false,
    });
    identity.findAuthProfileById.mockResolvedValue({
      id: userId,
      email: 'staff@example.test',
      name: 'Staff Person',
      isPlatformAdmin: false,
    });
    const result = await service.me();
    expect(result).toMatchObject({ activeStore: null, role: null, permissions: [] });
    expect(identity.findMembershipRole).not.toHaveBeenCalled();
  });

  it('uses the downgraded membership role on the next /me call', async () => {
    tenant.requireStaff.mockReturnValue({
      userId,
      sessionId: 'sid',
      activeStoreId: storeId,
      role: null,
      isPlatformAdmin: false,
    });
    identity.findAuthProfileById.mockResolvedValue({
      id: userId,
      email: 'staff@example.test',
      name: 'Staff Person',
      isPlatformAdmin: false,
    });
    identity.findMembershipRole.mockResolvedValue('STAFF');
    const result = await service.me();
    expect(result).toMatchObject({
      role: 'STAFF',
      permissions: ['catalog.manage', 'orders.fulfil'],
    });
  });

  it('returns a suspended active store in /me without blocking the profile', async () => {
    tenant.requireStaff.mockReturnValue({
      userId,
      sessionId: 'sid',
      activeStoreId: storeId,
      role: null,
      isPlatformAdmin: false,
    });
    identity.findAuthProfileById.mockResolvedValue({
      id: userId,
      email: 'staff@example.test',
      name: 'Staff Person',
      isPlatformAdmin: false,
    });
    identity.findStoreSummaryById.mockResolvedValue({
      id: storeId,
      slug: 'alpha',
      name: 'Alpha',
      status: 'SUSPENDED',
    });
    identity.findMembershipRole.mockResolvedValue('OWNER');
    await expect(service.me()).resolves.toMatchObject({
      activeStore: { id: storeId, status: 'SUSPENDED' },
      role: 'OWNER',
    });
  });

  it('uses live platform-admin status for all store permissions with an active store', async () => {
    tenant.requireStaff.mockReturnValue({
      userId,
      sessionId: 'sid',
      activeStoreId: storeId,
      role: null,
      isPlatformAdmin: true,
    });
    identity.findAuthProfileById.mockResolvedValue({
      id: userId,
      email: 'staff@example.test',
      name: 'Staff Person',
      isPlatformAdmin: true,
    });
    const result = await service.me();
    expect(result.role).toBeNull();
    expect(result.permissions).toContain('orders.refund');
    expect(result.permissions).not.toContain('store.create_suspend');
    expect(identity.findMembershipRole).not.toHaveBeenCalled();
  });
});
