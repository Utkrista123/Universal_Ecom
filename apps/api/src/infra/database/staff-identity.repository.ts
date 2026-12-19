import { Injectable } from '@nestjs/common';
import type { AccountStatus, StoreRole, StoreStatus } from '../../generated/prisma/client.js';
import { PrismaService } from './prisma.service.js';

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
    lockedUntil: Date | null;
    isPlatformAdmin: boolean;
    memberships: { role: StoreRole }[];
  };
  store: { id: string; slug: string; name: string; status: StoreStatus } | null;
}

export interface StaffSessionCreate {
  userId: string;
  familyId: string;
  tokenHash: string;
  activeStoreId: string | null;
  expiresAt: Date;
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
              lockedUntil: true,
              isPlatformAdmin: true,
              memberships: {
                where: { storeId: activeStoreId ?? '00000000-0000-7000-8000-000000000000' },
                take: 1,
                select: { role: true },
              },
            },
          },
          activeStore: { select: { id: true, slug: true, name: true, status: true } },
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

  createSession(
    input: StaffSessionCreate,
  ): Promise<{ id: string; expiresAt: Date; activeStoreId: string | null }> {
    return this.prisma.staffSession.create({
      data: input,
      select: { id: true, expiresAt: true, activeStoreId: true },
    });
  }

  rotateSession(id: string, now: Date, input: StaffSessionCreate): Promise<number> {
    return this.prisma
      .$transaction(async (tx) => {
        const updated = await tx.staffSession.updateMany({
          where: { id, usedAt: null, revokedAt: null, expiresAt: { gt: now } },
          data: { usedAt: now },
        });
        if (updated.count !== 1) return 0;
        await tx.staffSession.create({ data: input, select: { id: true } });
        return 1;
      })
      .catch((error: unknown) => {
        if (
          typeof error === 'object' &&
          error !== null &&
          'code' in error &&
          error.code === 'P2002'
        ) {
          return 0;
        }
        throw error;
      });
  }

  revokeFamily(familyId: string, now: Date): Promise<number> {
    return this.prisma.staffSession
      .updateMany({ where: { familyId, revokedAt: null }, data: { revokedAt: now } })
      .then((result) => result.count);
  }

  revokeSession(id: string, now: Date): Promise<number> {
    return this.prisma.staffSession
      .updateMany({ where: { id, revokedAt: null }, data: { revokedAt: now } })
      .then((result) => result.count);
  }
}
