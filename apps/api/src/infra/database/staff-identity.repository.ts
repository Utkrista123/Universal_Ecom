import { Injectable } from '@nestjs/common';
import type { AccountStatus, StoreRole, StoreStatus } from '../../generated/prisma/client.js';
import { PrismaService } from './prisma.service.js';
import { createStaffSessionFamilyLocker } from './session-family-lock.js';

export interface StaffLoginIdentity {
  id: string;
  email: string;
  passwordHash: string;
  name: string;
  status: AccountStatus;
  isPlatformAdmin: boolean;
  failedLoginCount: number;
  lockedUntil: Date | null;
  memberships: StaffMembershipView[];
}

export interface StaffMembershipView {
  storeId: string;
  role: StoreRole;
  store: { id: string; slug: string; name: string; status: StoreStatus };
}

export interface StaffGuardSnapshot {
  id: string;
  userId: string;
  familyId: string;
  activeStoreId: string | null;
  expiresAt: Date;
  revokedAt: Date | null;
  user: {
    id: string;
    status: AccountStatus;
    isPlatformAdmin: boolean;
    memberships: { role: StoreRole }[];
  };
  store: {
    id: string;
    slug: string;
    name: string;
    status: StoreStatus;
    currency: string;
    timezone: string;
    defaultLocale: string;
    settings: {
      contactEmail: string | null;
      contactPhone: string | null;
      primaryColor: string | null;
      logoUrl: string | null;
      supportedLocales: string[];
      flatShippingAmount: number;
      freeShippingThreshold: number | null;
      cashOnDeliveryEnabled: boolean;
    } | null;
  } | null;
}

export interface StaffSessionCreate {
  userId: string;
  familyId: string;
  tokenHash: string;
  activeStoreId: string | null;
  expiresAt: Date;
}

export interface StaffSessionRecord {
  id: string;
  userId: string;
  user: { status: AccountStatus };
  familyId: string;
  tokenHash: string;
  activeStoreId: string | null;
  expiresAt: Date;
  usedAt: Date | null;
  revokedAt: Date | null;
}

export interface StaffAuthProfile {
  id: string;
  email: string;
  name: string;
  isPlatformAdmin: boolean;
}

export interface StaffStoreSummary {
  id: string;
  slug: string;
  name: string;
  status: StoreStatus;
}

/** Narrow feature boundary for global staff identity and authorization records. */
@Injectable()
export class StaffIdentityRepository {
  constructor(private readonly prisma: PrismaService) {}

  findLoginIdentityByEmail(email: string): Promise<StaffLoginIdentity | null> {
    return this.prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        email: true,
        passwordHash: true,
        name: true,
        status: true,
        isPlatformAdmin: true,
        failedLoginCount: true,
        lockedUntil: true,
        memberships: {
          select: {
            storeId: true,
            role: true,
            store: { select: { id: true, slug: true, name: true, status: true } },
          },
        },
      },
    });
  }

  findMemberships(userId: string): Promise<StaffMembershipView[]> {
    return this.prisma.membership.findMany({
      where: { userId },
      select: {
        storeId: true,
        role: true,
        store: { select: { id: true, slug: true, name: true, status: true } },
      },
      orderBy: { store: { slug: 'asc' } },
    });
  }

  findAuthProfileById(userId: string): Promise<StaffAuthProfile | null> {
    return this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, name: true, isPlatformAdmin: true },
    });
  }

  findStoreSummaryById(storeId: string): Promise<StaffStoreSummary | null> {
    return this.prisma.store.findUnique({
      where: { id: storeId },
      select: { id: true, slug: true, name: true, status: true },
    });
  }

  findMembershipRole(userId: string, storeId: string): Promise<StoreRole | null> {
    return this.prisma.membership
      .findFirst({ where: { userId, storeId }, select: { role: true } })
      .then((membership) => membership?.role ?? null);
  }

  async recordLoginFailure(
    userId: string,
    now: Date,
    maxAttempts: number,
    baseLockMinutes: number,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.user.updateMany({
        where: {
          id: userId,
          status: 'ACTIVE',
          OR: [{ lockedUntil: null }, { lockedUntil: { lte: now } }],
        },
        data: { failedLoginCount: { increment: 1 } },
      });
      if (updated.count !== 1) return;
      const current = await tx.user.findUnique({
        where: { id: userId },
        select: { failedLoginCount: true },
      });
      if (!current) return;
      const count = current.failedLoginCount;
      if (count < maxAttempts || count % maxAttempts !== 0) return;
      const level = Math.floor(count / maxAttempts) - 1;
      const lockMinutes = Math.min(baseLockMinutes * 2 ** level, 15);
      await tx.user.updateMany({
        where: {
          id: userId,
          status: 'ACTIVE',
          failedLoginCount: count,
          OR: [{ lockedUntil: null }, { lockedUntil: { lte: now } }],
        },
        data: { lockedUntil: new Date(now.getTime() + lockMinutes * 60_000) },
      });
    });
  }

  async resetLoginFailures(userId: string): Promise<void> {
    await this.prisma.user.updateMany({
      where: { id: userId, status: 'ACTIVE' },
      data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() },
    });
  }

  findGuardSnapshot(
    sessionId: string,
    userId: string,
    activeStoreId: string | null,
  ): Promise<StaffGuardSnapshot | null> {
    return this.prisma.staffSession
      .findFirst({
        where: { id: sessionId, userId },
        select: {
          id: true,
          userId: true,
          familyId: true,
          activeStoreId: true,
          expiresAt: true,
          revokedAt: true,
          user: {
            select: {
              id: true,
              status: true,
              isPlatformAdmin: true,
              memberships: {
                where: { userId, storeId: activeStoreId ?? '00000000-0000-7000-8000-000000000000' },
                take: 1,
                select: { role: true },
              },
            },
          },
          activeStore: {
            select: {
              id: true,
              slug: true,
              name: true,
              status: true,
              currency: true,
              timezone: true,
              defaultLocale: true,
              settings: {
                select: {
                  contactEmail: true,
                  contactPhone: true,
                  primaryColor: true,
                  logoUrl: true,
                  supportedLocales: true,
                  flatShippingAmount: true,
                  freeShippingThreshold: true,
                  cashOnDeliveryEnabled: true,
                },
              },
            },
          },
        },
      })
      .then((row) =>
        row
          ? {
              id: row.id,
              userId: row.userId,
              familyId: row.familyId,
              activeStoreId: row.activeStoreId,
              expiresAt: row.expiresAt,
              revokedAt: row.revokedAt,
              user: {
                ...row.user,
                memberships: activeStoreId === null ? [] : row.user.memberships,
              },
              store: row.activeStore,
            }
          : null,
      );
  }

  findStoreStatusById(id: string): Promise<{ id: string; status: StoreStatus } | null> {
    return this.prisma.store.findUnique({ where: { id }, select: { id: true, status: true } });
  }

  findSessionByTokenHash(tokenHash: string): Promise<StaffSessionRecord | null> {
    return this.prisma.staffSession.findUnique({
      where: { tokenHash },
      select: {
        id: true,
        userId: true,
        user: { select: { status: true } },
        familyId: true,
        tokenHash: true,
        activeStoreId: true,
        expiresAt: true,
        usedAt: true,
        revokedAt: true,
      },
    });
  }

  findStoreAccess(
    userId: string,
    storeId: string,
  ): Promise<{
    isPlatformAdmin: boolean;
    membershipRole: StoreRole | null;
    storeStatus: StoreStatus | null;
  } | null> {
    return this.prisma.user
      .findUnique({
        where: { id: userId },
        select: {
          isPlatformAdmin: true,
          memberships: { where: { storeId }, take: 1, select: { role: true } },
        },
      })
      .then(async (user) => {
        if (!user) return null;
        const store = await this.prisma.store.findUnique({
          where: { id: storeId },
          select: { status: true },
        });
        return {
          isPlatformAdmin: user.isPlatformAdmin,
          membershipRole: user.memberships[0]?.role ?? null,
          storeStatus: store?.status ?? null,
        };
      });
  }

  findPlatformAdminStatus(userId: string): Promise<boolean> {
    return this.prisma.user
      .findUnique({ where: { id: userId }, select: { isPlatformAdmin: true } })
      .then((user) => user?.isPlatformAdmin ?? false);
  }

  findSessionFamilyId(sessionId: string, userId: string): Promise<string | null> {
    return this.prisma.staffSession
      .findFirst({
        where: { id: sessionId, userId },
        select: { familyId: true },
      })
      .then((session) => session?.familyId ?? null);
  }

  setSessionActiveStore(
    sessionId: string,
    userId: string,
    familyId: string,
    activeStoreId: string | null,
  ): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      const lockStaffSessionFamily = createStaffSessionFamilyLocker(tx);
      await lockStaffSessionFamily(familyId);
      return tx.staffSession
        .updateMany({
          where: {
            id: sessionId,
            userId,
            familyId,
            revokedAt: null,
            expiresAt: { gt: new Date() },
          },
          data: { activeStoreId },
        })
        .then((result) => result.count);
    });
  }

  createSession(
    input: StaffSessionCreate,
  ): Promise<{ id: string; expiresAt: Date; activeStoreId: string | null }> {
    return this.prisma.staffSession.create({
      data: input,
      select: { id: true, expiresAt: true, activeStoreId: true },
    });
  }

  rotateSession(id: string, now: Date, input: StaffSessionCreate): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      const lockStaffSessionFamily = createStaffSessionFamilyLocker(tx);
      await lockStaffSessionFamily(input.familyId);
      const current = await tx.staffSession.findUnique({ where: { id } });
      if (!current || current.revokedAt || current.expiresAt <= now || current.usedAt) return 0;
      const updated = await tx.staffSession.updateMany({
        where: { id, usedAt: null, revokedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      });
      if (updated.count !== 1) return 0;
      await tx.staffSession.create({ data: input, select: { id: true } });
      return 1;
    });
  }

  revokeFamily(familyId: string, now: Date): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      const lockStaffSessionFamily = createStaffSessionFamilyLocker(tx);
      await lockStaffSessionFamily(familyId);
      const result = await tx.staffSession.updateMany({
        where: { familyId, revokedAt: null },
        data: { revokedAt: now },
      });
      return result.count;
    });
  }

  revokeSession(id: string, now: Date): Promise<number> {
    return this.prisma.staffSession
      .updateMany({ where: { id, revokedAt: null }, data: { revokedAt: now } })
      .then((result) => result.count);
  }
}
