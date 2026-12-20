import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { assertPasswordAllowed } from '../../common/auth/password-policy.js';
import { PasswordService } from '../../common/auth/password.service.js';
import { TenantDbService } from '../../infra/database/tenant-db.service.js';
import { TenantContextService } from '../../common/tenancy/tenant-context.js';
import { AppConfigService } from '../../config/config.service.js';
import { SessionService, type CustomerView, type TokenPair } from './session.service.js';
import { isLoginLocked, nextFailedLoginState } from './lockout.js';

@Injectable()
export class CustomerAuthService {
  constructor(
    private readonly db: TenantDbService,
    private readonly context: TenantContextService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
    private readonly config: AppConfigService,
  ) {}

  async register(input: {
    email: string;
    password: string;
    name: string;
    phone?: string;
  }): Promise<TokenPair> {
    const passwordHash = await this.passwords.hash(input.password);
    try {
      return await this.db.transaction(async (tx) => {
        const existing = await tx.customer.findFirst({
          where: { email: input.email },
          select: { id: true },
        });
        if (existing) throw this.duplicateEmail();
        const customer = await tx.customer.create({
          data: {
            storeId: this.context.requireStore().id,
            email: input.email,
            passwordHash,
            name: input.name,
            phone: input.phone ?? null,
          },
        });
        return this.sessions.createInTransaction(tx, this.view(customer));
      });
    } catch (error) {
      if (error instanceof ConflictException) throw error;
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002')
        throw this.duplicateEmail();
      throw error;
    }
  }

  async login(email: string, password: string): Promise<TokenPair> {
    const customer = await this.db.db.customer.findFirst({ where: { email } });
    const now = new Date();
    const locked = customer !== null && isLoginLocked(customer.lockedUntil, now);
    const usableHash = customer?.status === 'ACTIVE' && !locked ? customer.passwordHash : null;
    const passwordMatches = await this.passwords.verifyOrDummy(usableHash, password);
    if (!customer || customer.status !== 'ACTIVE' || locked || !passwordMatches) {
      if (customer?.status === 'ACTIVE' && !locked && !passwordMatches)
        await this.recordFailure(customer.id, now);
      throw this.invalidCredentials();
    }
    await this.db.db.customer.update({
      where: { id: customer.id },
      data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: now },
    });
    return this.sessions.create(this.view(customer));
  }

  async refresh(refreshToken: string): Promise<TokenPair> {
    return this.sessions.refresh(refreshToken);
  }

  async logout(refreshToken: string): Promise<void> {
    if (!/^rt_[A-Za-z0-9_-]{20,128}$/.test(refreshToken)) return;
    await this.sessions.revokeFamilyByToken(refreshToken);
  }

  async logoutAll(customerId: string): Promise<void> {
    await this.sessions.revokeCustomerSessions(customerId);
  }

  async changePassword(
    customerId: string,
    familyId: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<void> {
    const customer = await this.db.db.customer.findFirst({ where: { id: customerId } });
    if (
      !customer ||
      customer.status !== 'ACTIVE' ||
      !(await this.passwords.verify(customer.passwordHash, currentPassword))
    ) {
      if (customer?.status === 'ACTIVE') await this.recordFailure(customer.id, new Date());
      throw this.invalidCredentials();
    }
    try {
      assertPasswordAllowed(newPassword, { email: customer.email });
    } catch (error) {
      throw new BadRequestException(
        { details: [{ path: 'newPassword', message: (error as Error).message }] },
        { errorCode: 'VALIDATION_ERROR' },
      );
    }
    const passwordHash = await this.passwords.hash(newPassword);
    const families = await this.db.db.customerSession.findMany({
      where: { customerId: customer.id, familyId: { not: familyId }, revokedAt: null },
      distinct: ['familyId'],
      orderBy: { familyId: 'asc' },
      select: { familyId: true },
    });
    await this.db.transaction(async (tx) => {
      for (const family of families) await tx.lockCustomerSessionFamily(family.familyId);
      await tx.customer.update({
        where: { id: customer.id },
        data: { passwordHash, failedLoginCount: 0, lockedUntil: null },
      });
      await tx.customerSession.updateMany({
        where: { customerId: customer.id, familyId: { not: familyId }, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    });
  }

  async getCurrent(
    customerId: string,
  ): Promise<
    CustomerView & { phone: string | null; emailVerifiedAt: Date | null; createdAt: Date }
  > {
    const customer = await this.db.db.customer.findUnique({ where: { id: customerId } });
    if (!customer) throw this.invalidCredentials();
    return {
      ...this.view(customer),
      phone: customer.phone,
      emailVerifiedAt: customer.emailVerifiedAt,
      createdAt: customer.createdAt,
    };
  }

  async updateCurrent(customerId: string, input: { name?: string; phone?: string | null }) {
    await this.db.db.customer.update({ where: { id: customerId }, data: input });
    return this.getCurrent(customerId);
  }

  private async recordFailure(customerId: string, now: Date): Promise<void> {
    const updated = await this.db.db.customer.updateMany({
      where: { id: customerId, status: 'ACTIVE' },
      data: { failedLoginCount: { increment: 1 } },
    });
    if (updated.count === 1) {
      const current = await this.db.db.customer.findFirst({
        where: { id: customerId },
        select: { failedLoginCount: true },
      });
      const state = nextFailedLoginState(
        (current?.failedLoginCount ?? 0) - 1,
        now,
        this.config.settings.LOGIN_MAX_FAILED_ATTEMPTS,
        this.config.settings.LOGIN_LOCK_MINUTES,
      );
      if (!state.lockedUntil) return;
      await this.db.db.customer.updateMany({
        where: {
          id: customerId,
          failedLoginCount: { gte: this.config.settings.LOGIN_MAX_FAILED_ATTEMPTS },
          OR: [{ lockedUntil: null }, { lockedUntil: { lte: now } }],
        },
        data: { lockedUntil: state.lockedUntil },
      });
    }
  }

  private view(customer: { id: string; email: string; name: string }): CustomerView {
    return { id: customer.id, email: customer.email, name: customer.name };
  }
  private duplicateEmail(): ConflictException {
    return new ConflictException('An account with this email already exists.', {
      errorCode: 'EMAIL_ALREADY_REGISTERED',
    });
  }
  private invalidCredentials(): UnauthorizedException {
    return new UnauthorizedException('The email or password is not correct.', {
      errorCode: 'INVALID_CREDENTIALS',
    });
  }
}
