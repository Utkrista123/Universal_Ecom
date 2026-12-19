import { Injectable, UnauthorizedException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PinoLogger } from 'nestjs-pino';
import { AppConfigService } from '../../config/config.service.js';
import {
  createRefreshToken,
  hashRefreshToken,
  isWellFormedRefreshToken,
} from '../../common/auth/refresh-token.js';
import {
  TenantDbService,
  type TenantDbTransactionClient,
} from '../../infra/database/tenant-db.service.js';
import { TenantContextService } from '../../common/tenancy/tenant-context.js';
import { AccessTokenService } from '../../common/auth/access-token.service.js';

export const REFRESH_REUSE_GRACE_SECONDS = 10;

export interface CustomerView {
  id: string;
  email: string;
  name: string;
}
export interface TokenPair {
  tokenType: 'Bearer';
  accessToken: string;
  accessTokenExpiresAt: string;
  refreshToken: string;
  refreshTokenExpiresAt: string;
  customer: CustomerView;
}

@Injectable()
export class SessionService {
  constructor(
    private readonly db: TenantDbService,
    private readonly context: TenantContextService,
    private readonly config: AppConfigService,
    private readonly accessTokens: AccessTokenService,
    private readonly requestLogger: PinoLogger,
  ) {}

  async createInTransaction(
    tx: TenantDbTransactionClient,
    customer: CustomerView,
    familyId: string = randomUUID(),
  ): Promise<TokenPair> {
    const now = new Date();
    const refresh = createRefreshToken(this.config.settings.REFRESH_TOKEN_PEPPER);
    const session = await tx.customerSession.create({
      data: {
        storeId: this.context.requireStore().id,
        customerId: customer.id,
        familyId,
        tokenHash: refresh.hash,
        expiresAt: new Date(
          now.getTime() + this.config.settings.REFRESH_TOKEN_TTL_DAYS * 86_400_000,
        ),
      },
    });
    const access = await this.accessTokens.signCustomerAccessToken({
      customerId: customer.id,
      sessionId: session.id,
      storeId: this.context.requireStore().id,
    });
    return {
      tokenType: 'Bearer',
      accessToken: access.token,
      accessTokenExpiresAt: access.expiresAt.toISOString(),
      refreshToken: refresh.token,
      refreshTokenExpiresAt: session.expiresAt.toISOString(),
      customer,
    };
  }

  async create(customer: CustomerView, familyId?: string): Promise<TokenPair> {
    return this.db.transaction((tx) => this.createInTransaction(tx, customer, familyId));
  }

  async refresh(token: string): Promise<TokenPair> {
    if (!isWellFormedRefreshToken(token)) throw this.invalidRefresh();
    const tokenHash = hashRefreshToken(token, this.config.settings.REFRESH_TOKEN_PEPPER);
    const session = await this.db.db.customerSession.findUnique({ where: { tokenHash } });
    if (!session) throw this.invalidRefresh();
    const customer = await this.db.db.customer.findUnique({ where: { id: session.customerId } });
    if (
      !customer ||
      customer.status !== 'ACTIVE' ||
      session.revokedAt ||
      session.expiresAt <= new Date()
    )
      throw this.invalidRefresh();
    if (session.usedAt) return this.handleReuse(session, customer.id);

    return this.db.transaction(async (tx) => {
      const now = new Date();
      const updated = await tx.customerSession.updateMany({
        where: { id: session.id, usedAt: null, revokedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      });
      if (updated.count === 1) return this.createInTransaction(tx, customer, session.familyId);
      const latest = await tx.customerSession.findUnique({ where: { id: session.id } });
      if (!latest || latest.revokedAt || latest.expiresAt <= now || latest.usedAt === null)
        throw this.invalidRefresh();
      if (now.getTime() - latest.usedAt.getTime() < REFRESH_REUSE_GRACE_SECONDS * 1000)
        throw this.invalidRefresh();
      await tx.customerSession.updateMany({
        where: { familyId: latest.familyId, revokedAt: null },
        data: { revokedAt: now },
      });
      this.logReuse(customer.id, latest.familyId);
      throw this.invalidRefresh();
    });
  }

  async revokeFamilyByToken(token: string): Promise<void> {
    if (!isWellFormedRefreshToken(token)) throw this.invalidRefresh();
    const tokenHash = hashRefreshToken(token, this.config.settings.REFRESH_TOKEN_PEPPER);
    const session = await this.db.db.customerSession.findUnique({ where: { tokenHash } });
    if (session)
      await this.db.db.customerSession.updateMany({
        where: { familyId: session.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
  }

  async revokeCustomerSessions(customerId: string, exceptFamilyId?: string): Promise<void> {
    await this.db.db.customerSession.updateMany({
      where: {
        customerId,
        revokedAt: null,
        ...(exceptFamilyId ? { familyId: { not: exceptFamilyId } } : {}),
      },
      data: { revokedAt: new Date() },
    });
  }

  private async handleReuse(
    session: { familyId: string; usedAt: Date | null },
    customerId: string,
  ): Promise<never> {
    if (
      session.usedAt &&
      Date.now() - session.usedAt.getTime() >= REFRESH_REUSE_GRACE_SECONDS * 1000
    ) {
      await this.db.db.customerSession.updateMany({
        where: { familyId: session.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      this.logReuse(customerId, session.familyId);
    }
    throw this.invalidRefresh();
  }

  private logReuse(customerId: string, familyId: string): void {
    this.requestLogger.warn(
      { storeSlug: this.context.requireStore().slug, customerId, familyId },
      'refresh token reuse detected',
    );
  }

  private invalidRefresh(): UnauthorizedException {
    return new UnauthorizedException('The refresh token is not valid.', {
      errorCode: 'INVALID_REFRESH_TOKEN',
    });
  }
}
