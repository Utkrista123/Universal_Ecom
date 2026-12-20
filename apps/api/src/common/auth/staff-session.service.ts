import { Injectable, Optional, UnauthorizedException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PinoLogger } from 'nestjs-pino';
import { AppConfigService } from '../../config/config.service.js';
import {
  StaffIdentityRepository,
  type StaffSessionRecord,
} from '../../infra/database/staff-identity.repository.js';
import { AccessTokenService } from './access-token.service.js';
import { createRefreshToken, hashRefreshToken, isWellFormedRefreshToken } from './refresh-token.js';
import { REFRESH_REUSE_GRACE_SECONDS } from '../../modules/customer-auth/session.service.js';
import { StoreAdminGlobalService } from '../../infra/database/store-admin-global.service.js';

type StaffRole = 'OWNER' | 'ADMIN' | 'STAFF';

export interface StaffTokenPair {
  tokenType: 'Bearer';
  accessToken: string;
  accessTokenExpiresAt: string;
  refreshToken: string;
  refreshTokenExpiresAt: string;
}

@Injectable()
export class StaffSessionService {
  constructor(
    private readonly identity: StaffIdentityRepository,
    private readonly config: AppConfigService,
    private readonly accessTokens: AccessTokenService,
    private readonly requestLogger: PinoLogger,
    @Optional() private readonly storeAdmin?: StoreAdminGlobalService,
  ) {}

  async create(userId: string, activeStoreId: string | null): Promise<StaffTokenPair> {
    const scope = await this.resolveScope(userId, activeStoreId);
    const now = new Date();
    const refresh = createRefreshToken(this.config.settings.REFRESH_TOKEN_PEPPER);
    const session = await this.identity.createSession({
      userId,
      familyId: randomUUID(),
      tokenHash: refresh.hash,
      activeStoreId: scope.storeId,
      expiresAt: new Date(now.getTime() + this.config.settings.REFRESH_TOKEN_TTL_DAYS * 86_400_000),
    });
    return this.tokenPair(
      session.id,
      userId,
      session.activeStoreId,
      scope.role,
      scope.platform,
      refresh.token,
      session.expiresAt,
    );
  }

  async rotate(refreshToken: string): Promise<StaffTokenPair> {
    if (!isWellFormedRefreshToken(refreshToken)) throw this.invalidRefresh();
    const tokenHash = hashRefreshToken(refreshToken, this.config.settings.REFRESH_TOKEN_PEPPER);
    const session = await this.identity.findSessionByTokenHash(tokenHash);
    const now = new Date();
    if (
      !session ||
      session.user.status !== 'ACTIVE' ||
      session.revokedAt ||
      session.expiresAt <= now
    )
      throw this.invalidRefresh();
    if (session.usedAt) return this.handleReuse(session);

    const scope = await this.resolveScope(session.userId, session.activeStoreId);
    const refresh = createRefreshToken(this.config.settings.REFRESH_TOKEN_PEPPER);
    const expiresAt = new Date(
      now.getTime() + this.config.settings.REFRESH_TOKEN_TTL_DAYS * 86_400_000,
    );
    const rotated = await this.identity.rotateSession(session.id, now, {
      userId: session.userId,
      familyId: session.familyId,
      tokenHash: refresh.hash,
      activeStoreId: scope.storeId,
      expiresAt,
    });
    if (rotated === 1) {
      const replacement = await this.identity.findSessionByTokenHash(refresh.hash);
      if (!replacement) throw new Error('Rotated staff session was not persisted.');
      return this.tokenPair(
        replacement.id,
        session.userId,
        scope.storeId,
        scope.role,
        scope.platform,
        refresh.token,
        replacement.expiresAt,
      );
    }
    const latest = await this.identity.findSessionByTokenHash(tokenHash);
    if (latest?.usedAt) return this.handleReuse(latest);
    throw this.invalidRefresh();
  }

  async revokeFamily(refreshToken: string): Promise<void> {
    if (!isWellFormedRefreshToken(refreshToken)) return;
    const session = await this.identity.findSessionByTokenHash(
      hashRefreshToken(refreshToken, this.config.settings.REFRESH_TOKEN_PEPPER),
    );
    if (session) await this.identity.revokeFamily(session.familyId, new Date());
  }

  async switchStore(
    sessionId: string,
    userId: string,
    storeId: string,
    requestId: string | null = null,
    knownFamilyId?: string,
  ): Promise<{ accessToken: string; accessTokenExpiresAt: string }> {
    const familyId = knownFamilyId ?? (await this.identity.findSessionFamilyId(sessionId, userId));
    if (!familyId) throw this.invalidRefresh();
    const scope = await this.resolveScope(userId, storeId);
    if (!scope.storeId) throw this.invalidRefresh();
    if (this.storeAdmin) {
      await this.storeAdmin.switchStoreWithAudit(
        sessionId,
        userId,
        familyId,
        storeId,
        scope.platform && !scope.hasMembership,
        requestId,
      );
    } else {
      const changed = await this.identity.setSessionActiveStore(
        sessionId,
        userId,
        familyId,
        storeId,
      );
      if (changed !== 1) throw this.invalidRefresh();
    }
    const access = await this.accessTokens.signStaffAccessToken({
      userId,
      sessionId,
      storeId,
      role: scope.role,
      platform: scope.platform,
    });
    return { accessToken: access.token, accessTokenExpiresAt: access.expiresAt.toISOString() };
  }

  private async resolveScope(
    userId: string,
    storeId: string | null,
  ): Promise<{
    storeId: string | null;
    role: StaffRole | null;
    platform: boolean;
    hasMembership: boolean;
  }> {
    if (storeId === null)
      return {
        storeId: null,
        role: null,
        platform: await this.identity.findPlatformAdminStatus(userId),
        hasMembership: false,
      };
    const access = await this.identity.findStoreAccess(userId, storeId);
    if (!access || access.storeStatus !== 'ACTIVE')
      return {
        storeId: null,
        role: null,
        platform: access?.isPlatformAdmin ?? false,
        hasMembership: Boolean(access?.membershipRole),
      };
    if (access.isPlatformAdmin)
      return { storeId, role: null, platform: true, hasMembership: Boolean(access.membershipRole) };
    if (!access.membershipRole)
      return { storeId: null, role: null, platform: false, hasMembership: false };
    return { storeId, role: access.membershipRole, platform: false, hasMembership: true };
  }

  private async tokenPair(
    sessionId: string,
    userId: string,
    storeId: string | null,
    role: StaffRole | null,
    platform: boolean,
    refreshToken: string,
    refreshExpiresAt: Date,
  ): Promise<StaffTokenPair> {
    const access = await this.accessTokens.signStaffAccessToken({
      userId,
      sessionId,
      storeId,
      role,
      platform,
    });
    return {
      tokenType: 'Bearer',
      accessToken: access.token,
      accessTokenExpiresAt: access.expiresAt.toISOString(),
      refreshToken,
      refreshTokenExpiresAt: refreshExpiresAt.toISOString(),
    };
  }

  private async handleReuse(session: StaffSessionRecord): Promise<never> {
    if (
      session.usedAt &&
      Date.now() - session.usedAt.getTime() >= REFRESH_REUSE_GRACE_SECONDS * 1000
    ) {
      await this.identity.revokeFamily(session.familyId, new Date());
      this.requestLogger.warn(
        { userId: session.userId, familyId: session.familyId },
        'staff refresh token reuse detected',
      );
    }
    throw this.invalidRefresh();
  }

  private invalidRefresh(): UnauthorizedException {
    return new UnauthorizedException('The refresh token is not valid.', {
      errorCode: 'INVALID_REFRESH_TOKEN',
    });
  }
}
