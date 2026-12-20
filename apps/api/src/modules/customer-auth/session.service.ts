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

    const result = await this.db.transaction(async (tx) => {
      await tx.lockCustomerSessionFamily(session.familyId);
      const now = new Date();
      const current = await tx.customerSession.findUnique({ where: { id: session.id } });
      const currentCustomer = await tx.customer.findUnique({ where: { id: session.customerId } });
      // The initial read predates the family lock and may be stale after logout completes.
      if (
        !current ||
        !currentCustomer ||
        currentCustomer.status !== 'ACTIVE' ||
        current.revokedAt ||
        current.expiresAt <= now
      )
        return { pair: null, reuse: null };
      if (current.usedAt) {
        if (now.getTime() - current.usedAt.getTime() < REFRESH_REUSE_GRACE_SECONDS * 1000)
          return { pair: null, reuse: null };
        await tx.customerSession.updateMany({
          where: { familyId: current.familyId, revokedAt: null },
          data: { revokedAt: now },
        });
        return {
          pair: null,
          reuse: { customerId: currentCustomer.id, familyId: current.familyId },
        };
      }
      const updated = await tx.customerSession.updateMany({
        where: { id: current.id, usedAt: null, revokedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      });
      if (updated.count === 1)
        return {
          pair: await this.createInTransaction(
            tx,
            {
              id: currentCustomer.id,
              email: currentCustomer.email,
              name: currentCustomer.name,
            },
            session.familyId,
          ),
          reuse: null,
        };
      return { pair: null, reuse: null };
    });
    if (result.reuse) this.logReuse(result.reuse.customerId, result.reuse.familyId);
    if (!result.pair) throw this.invalidRefresh();
    return result.pair;
  }

  async revokeFamilyByToken(token: string): Promise<void> {
    if (!isWellFormedRefreshToken(token)) throw this.invalidRefresh();
    const tokenHash = hashRefreshToken(token, this.config.settings.REFRESH_TOKEN_PEPPER);
    const session = await this.db.db.customerSession.findUnique({ where: { tokenHash } });
    if (session)
      await this.db.transaction(async (tx) => {
        await tx.lockCustomerSessionFamily(session.familyId);
        await tx.customerSession.updateMany({
          where: { familyId: session.familyId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      });
  }

  async revokeCustomerSessions(customerId: string, exceptFamilyId?: string): Promise<void> {
    const families = await this.db.db.customerSession.findMany({
      where: {
        customerId,
        revokedAt: null,
        ...(exceptFamilyId ? { familyId: { not: exceptFamilyId } } : {}),
      },
      distinct: ['familyId'],
      orderBy: { familyId: 'asc' },
      select: { familyId: true },
    });
    await this.db.transaction(async (tx) => {
      for (const { familyId } of families) await tx.lockCustomerSessionFamily(familyId);
      await tx.customerSession.updateMany({
        where: {
          customerId,
          revokedAt: null,
          ...(exceptFamilyId ? { familyId: { not: exceptFamilyId } } : {}),
        },
        data: { revokedAt: new Date() },
      });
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
      await this.db.transaction(async (tx) => {
        await tx.lockCustomerSessionFamily(session.familyId);
        await tx.customerSession.updateMany({
          where: { familyId: session.familyId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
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
