import { Injectable, UnauthorizedException } from '@nestjs/common';
import { AppConfigService } from '../../config/config.service.js';
import { PasswordService } from '../../common/auth/password.service.js';
import { getEffectivePermissions } from '../../common/auth/permissions.js';
import { StaffSessionService } from '../../common/auth/staff-session.service.js';
import { TenantContextService } from '../../common/tenancy/tenant-context.js';
import { StaffIdentityRepository } from '../../infra/database/staff-identity.repository.js';

@Injectable()
export class StaffAuthService {
  constructor(
    private readonly identity: StaffIdentityRepository,
    private readonly passwords: PasswordService,
    private readonly sessions: StaffSessionService,
    private readonly context: TenantContextService,
    private readonly config: AppConfigService,
  ) {}

  async login(email: string, password: string) {
    const normalizedEmail = email.trim().toLowerCase();
    const identity = await this.identity.findLoginIdentityByEmail(normalizedEmail);
    const now = new Date();
    const locked =
      identity?.lockedUntil !== null &&
      identity?.lockedUntil !== undefined &&
      identity.lockedUntil > now;
    const eligible = identity?.status === 'ACTIVE' && !locked;
    const matches = await this.passwords.verifyOrDummy(
      eligible ? identity.passwordHash : null,
      password,
    );
    if (!identity || !eligible || !matches) {
      if (identity?.status === 'ACTIVE' && !locked && !matches) {
        await this.identity.recordLoginFailure(
          identity.id,
          now,
          this.config.settings.STAFF_LOGIN_MAX_FAILED_ATTEMPTS,
          this.config.settings.STAFF_LOGIN_LOCK_MINUTES,
        );
      }
      throw this.invalidCredentials();
    }

    await this.identity.resetLoginFailures(identity.id);
    const memberships = identity.memberships.map((membership) => ({
      storeId: membership.storeId,
      slug: membership.store.slug,
      name: membership.store.name,
      role: membership.role,
      storeStatus: membership.store.status,
    }));
    const selected =
      memberships.length === 1 && memberships[0]?.storeStatus === 'ACTIVE'
        ? memberships[0].storeId
        : null;
    const tokenPair = await this.sessions.create(identity.id, selected);
    return { ...tokenPair, memberships, activeStoreId: selected };
  }

  refresh(refreshToken: string) {
    return this.sessions.rotate(refreshToken);
  }

  logout(refreshToken: string): Promise<void> {
    return this.sessions.revokeFamily(refreshToken);
  }

  async switchStore(storeId: string, requestId: string | null = null) {
    const staff = this.context.requireStaff();
    const activeStore = await this.identity.findStoreSummaryById(storeId);
    if (!activeStore || activeStore.status !== 'ACTIVE') throw this.invalidCredentials();
    const token = await this.sessions.switchStore(
      staff.sessionId,
      staff.userId,
      storeId,
      requestId,
      staff.familyId,
    );
    return { ...token, activeStore };
  }

  async me() {
    const staff = this.context.requireStaff();
    const [user, memberships, activeStore] = await Promise.all([
      this.identity.findAuthProfileById(staff.userId),
      this.identity.findMemberships(staff.userId),
      staff.activeStoreId
        ? this.identity.findStoreSummaryById(staff.activeStoreId)
        : Promise.resolve(null),
    ]);
    if (!user) throw this.invalidCredentials();
    const role =
      staff.activeStoreId && !user.isPlatformAdmin
        ? await this.identity.findMembershipRole(user.id, staff.activeStoreId)
        : null;
    return {
      user: { id: user.id, email: user.email, name: user.name },
      memberships: memberships.map((membership) => ({
        storeId: membership.storeId,
        slug: membership.store.slug,
        name: membership.store.name,
        role: membership.role,
        storeStatus: membership.store.status,
      })),
      activeStore,
      role,
      permissions: staff.activeStoreId ? getEffectivePermissions(role, user.isPlatformAdmin) : [],
    };
  }

  private invalidCredentials(): UnauthorizedException {
    return new UnauthorizedException('The email or password is not correct.', {
      errorCode: 'INVALID_CREDENTIALS',
    });
  }
}
