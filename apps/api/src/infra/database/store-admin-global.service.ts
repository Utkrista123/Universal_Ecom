import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, StoreStatus, AuditAction } from '../../generated/prisma/client.js';
import { PrismaService } from './prisma.service.js';
import { createStaffSessionFamilyLocker } from './session-family-lock.js';
import { generateStoreKey } from '../../modules/stores/store-key.js';

const storeSelect = {
  id: true,
  slug: true,
  name: true,
  status: true,
  currency: true,
  timezone: true,
  defaultLocale: true,
  createdAt: true,
} as const;

export type PlatformAuditFilter = {
  storeId?: string;
  action?: AuditAction;
  actorUserId?: string;
  from?: Date;
  to?: Date;
  cursor?: { createdAt: Date; id: string };
  limit: number;
};

export interface AuditMetadataByAction {
  PLATFORM_STORE_CREATED: { slug: string; apiKeyPrefix: string };
  PLATFORM_STORE_STATUS_CHANGED: { status: StoreStatus };
  PLATFORM_DOMAIN_ADDED: { host: string; isPrimary: boolean };
  PLATFORM_DOMAIN_REMOVED: { host: string };
  PLATFORM_DOMAIN_PRIMARY_CHANGED: { host: string };
  PLATFORM_API_KEY_CREATED: { keyPrefix: string };
  PLATFORM_API_KEY_REVOKED: { keyPrefix: string };
  PLATFORM_ADMIN_STORE_ACCESS: { slug: string };
}

const auditMetadataKeys: Record<AuditAction, readonly string[]> = {
  PLATFORM_STORE_CREATED: ['slug', 'apiKeyPrefix'],
  PLATFORM_STORE_STATUS_CHANGED: ['status'],
  PLATFORM_DOMAIN_ADDED: ['host', 'isPrimary'],
  PLATFORM_DOMAIN_REMOVED: ['host'],
  PLATFORM_DOMAIN_PRIMARY_CHANGED: ['host'],
  PLATFORM_API_KEY_CREATED: ['keyPrefix'],
  PLATFORM_API_KEY_REVOKED: ['keyPrefix'],
  PLATFORM_ADMIN_STORE_ACCESS: ['slug'],
};

@Injectable()
export class StoreAdminGlobalService {
  constructor(private readonly prisma: PrismaService) {}

  async listStores(cursor: string | undefined, limit: number) {
    const rows = await this.prisma.store.findMany({
      where: cursor ? { id: { lt: cursor } } : undefined,
      orderBy: { id: 'desc' },
      take: Math.min(limit, 100) + 1,
      select: storeSelect,
    });
    const hasMore = rows.length > Math.min(limit, 100);
    const items = hasMore ? rows.slice(0, Math.min(limit, 100)) : rows;
    return { items, nextCursor: hasMore ? (items.at(-1)?.id ?? null) : null };
  }

  getStore(storeId: string) {
    return this.prisma.store.findUnique({
      where: { id: storeId },
      select: {
        ...storeSelect,
        domains: { orderBy: { createdAt: 'asc' as const } },
        settings: {
          omit: {
            flatShippingAmount: true,
            freeShippingThreshold: true,
            cashOnDeliveryEnabled: true,
          },
        },
      },
    });
  }

  async createStore(input: {
    slug: string;
    name: string;
    currency: string;
    timezone: string;
    defaultLocale: string;
    keyName: string;
    domain?: string;
    actorUserId: string;
    requestId: string | null;
  }) {
    const key = generateStoreKey();
    try {
      return await this.prisma.$transaction(async (tx) => {
        const store = await tx.store.create({
          data: {
            orderCounter: { create: {} },
            slug: input.slug,
            name: input.name,
            currency: input.currency,
            timezone: input.timezone,
            defaultLocale: input.defaultLocale,
          },
          select: storeSelect,
        });
        await tx.storeSettings.create({ data: { storeId: store.id } });
        if (input.domain) {
          await tx.storeDomain.create({
            data: { storeId: store.id, host: input.domain, isPrimary: true },
          });
        }
        const apiKey = await tx.storeApiKey.create({
          data: {
            storeId: store.id,
            name: input.keyName,
            keyPrefix: key.prefix,
            keyHash: key.hash,
          },
          select: { id: true, name: true, keyPrefix: true, createdAt: true },
        });
        await this.audit(tx, {
          action: AuditAction.PLATFORM_STORE_CREATED,
          actorUserId: input.actorUserId,
          storeId: store.id,
          targetType: 'store',
          targetId: store.id,
          requestId: input.requestId,
          metadata: { slug: store.slug, apiKeyPrefix: key.prefix },
        });
        return { store, apiKey, plaintextKey: key.key };
      });
    } catch (error) {
      if (this.isUniqueConflict(error))
        throw new ConflictException('Store slug or domain is already in use.', {
          errorCode: 'CONFLICT',
        });
      throw error;
    }
  }

  async setStoreStatus(
    storeId: string,
    status: StoreStatus,
    actorUserId: string,
    requestId: string | null,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const store = await tx.store
        .update({ where: { id: storeId }, data: { status }, select: storeSelect })
        .catch(() => null);
      if (!store) throw new NotFoundException('Store not found.', { errorCode: 'NOT_FOUND' });
      await this.audit(tx, {
        action: AuditAction.PLATFORM_STORE_STATUS_CHANGED,
        actorUserId,
        storeId,
        targetType: 'store',
        targetId: storeId,
        requestId,
        metadata: { status },
      });
      return store;
    });
  }

  async addDomain(storeId: string, host: string, actorUserId: string, requestId: string | null) {
    return this.prisma.$transaction(async (tx) => {
      await this.requireStore(tx, storeId);
      const isPrimary = !(await tx.storeDomain.findFirst({
        where: { storeId },
        select: { id: true },
      }));
      let domain;
      try {
        domain = await tx.storeDomain.create({
          data: { storeId, host, isPrimary },
          select: { id: true, host: true, isPrimary: true, verifiedAt: true, createdAt: true },
        });
      } catch (error) {
        if (this.isUniqueConflict(error))
          throw new ConflictException('Domain is already assigned.', { errorCode: 'CONFLICT' });
        throw error;
      }
      await this.audit(tx, {
        action: AuditAction.PLATFORM_DOMAIN_ADDED,
        actorUserId,
        storeId,
        targetType: 'store_domain',
        targetId: domain.id,
        requestId,
        metadata: { host, isPrimary },
      });
      return domain;
    });
  }

  async removeDomain(
    storeId: string,
    domainId: string,
    actorUserId: string,
    requestId: string | null,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const domain = await tx.storeDomain.findFirst({
        where: { id: domainId, storeId },
        select: { id: true, host: true, isPrimary: true },
      });
      if (!domain) throw new NotFoundException('Domain not found.', { errorCode: 'NOT_FOUND' });
      if (domain.isPrimary && (await tx.storeDomain.count({ where: { storeId } })) > 1)
        throw new ConflictException('Promote another domain before removing the primary domain.', {
          errorCode: 'PRIMARY_DOMAIN_REQUIRED',
        });
      await tx.storeDomain.delete({ where: { id: domain.id } });
      await this.audit(tx, {
        action: AuditAction.PLATFORM_DOMAIN_REMOVED,
        actorUserId,
        storeId,
        targetType: 'store_domain',
        targetId: domain.id,
        requestId,
        metadata: { host: domain.host },
      });
    });
  }

  async setPrimaryDomain(
    storeId: string,
    domainId: string,
    actorUserId: string,
    requestId: string | null,
  ) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await this.prisma.$transaction(
          async (tx) => {
            const domain = await tx.storeDomain.findFirst({
              where: { id: domainId, storeId },
              select: { id: true, host: true },
            });
            if (!domain)
              throw new NotFoundException('Domain not found.', { errorCode: 'NOT_FOUND' });
            await tx.storeDomain.updateMany({
              where: { storeId, isPrimary: true },
              data: { isPrimary: false },
            });
            const updated = await tx.storeDomain.update({
              where: { id: domainId },
              data: { isPrimary: true },
              select: { id: true, host: true, isPrimary: true },
            });
            await this.audit(tx, {
              action: AuditAction.PLATFORM_DOMAIN_PRIMARY_CHANGED,
              actorUserId,
              storeId,
              targetType: 'store_domain',
              targetId: domain.id,
              requestId,
              metadata: { host: domain.host },
            });
            return updated;
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );
      } catch (error) {
        if (
          attempt === 2 ||
          !(error instanceof Prisma.PrismaClientKnownRequestError) ||
          !['P2034', 'P2002'].includes(error.code)
        )
          throw error;
      }
    }
    throw new Error('Could not update primary domain.');
  }

  async createApiKey(storeId: string, name: string, actorUserId: string, requestId: string | null) {
    const key = generateStoreKey();
    return this.prisma.$transaction(async (tx) => {
      await this.requireStore(tx, storeId);
      const apiKey = await tx.storeApiKey.create({
        data: { storeId, name, keyPrefix: key.prefix, keyHash: key.hash },
        select: { id: true, name: true, keyPrefix: true, createdAt: true },
      });
      await this.audit(tx, {
        action: AuditAction.PLATFORM_API_KEY_CREATED,
        actorUserId,
        storeId,
        targetType: 'store_api_key',
        targetId: apiKey.id,
        requestId,
        metadata: { keyPrefix: key.prefix },
      });
      return { apiKey, plaintextKey: key.key };
    });
  }

  async revokeApiKey(
    storeId: string,
    keyId: string,
    actorUserId: string,
    requestId: string | null,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const key = await tx.storeApiKey.findFirst({
        where: { id: keyId, storeId },
        select: { id: true, keyPrefix: true, revokedAt: true },
      });
      if (!key || key.revokedAt)
        throw new NotFoundException('API key not found.', { errorCode: 'NOT_FOUND' });
      await tx.storeApiKey.update({ where: { id: key.id }, data: { revokedAt: new Date() } });
      await this.audit(tx, {
        action: AuditAction.PLATFORM_API_KEY_REVOKED,
        actorUserId,
        storeId,
        targetType: 'store_api_key',
        targetId: key.id,
        requestId,
        metadata: { keyPrefix: key.keyPrefix },
      });
    });
  }

  async listApiKeys(storeId: string) {
    return this.prisma.storeApiKey.findMany({
      where: { storeId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        name: true,
        keyPrefix: true,
        lastUsedAt: true,
        revokedAt: true,
        createdAt: true,
      },
    });
  }

  async listAuditLogs(filter: PlatformAuditFilter) {
    const where: Prisma.AuditLogWhereInput = {
      ...(filter.storeId ? { storeId: filter.storeId } : {}),
      ...(filter.action ? { action: filter.action } : {}),
      ...(filter.actorUserId ? { actorUserId: filter.actorUserId } : {}),
      ...(filter.from || filter.to
        ? {
            createdAt: {
              ...(filter.from ? { gte: filter.from } : {}),
              ...(filter.to ? { lte: filter.to } : {}),
            },
          }
        : {}),
      ...(filter.cursor
        ? {
            OR: [
              { createdAt: { lt: filter.cursor.createdAt } },
              { createdAt: filter.cursor.createdAt, id: { lt: filter.cursor.id } },
            ],
          }
        : {}),
    };
    const rows = await this.prisma.auditLog.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: Math.min(filter.limit, 100) + 1,
    });
    const hasMore = rows.length > Math.min(filter.limit, 100);
    const items = hasMore ? rows.slice(0, Math.min(filter.limit, 100)) : rows;
    const last = items.at(-1);
    return {
      items,
      nextCursor:
        hasMore && last
          ? Buffer.from(
              JSON.stringify({ createdAt: last.createdAt.toISOString(), id: last.id }),
            ).toString('base64url')
          : null,
    };
  }

  async switchStoreWithAudit(
    sessionId: string,
    userId: string,
    familyId: string,
    storeId: string,
    platformAccess: boolean,
    requestId: string | null,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const lockStaffSessionFamily = createStaffSessionFamilyLocker(tx);
      await lockStaffSessionFamily(familyId);
      const store = await this.requireStore(tx, storeId);
      const changed = await tx.staffSession.updateMany({
        where: { id: sessionId, userId, familyId, revokedAt: null, expiresAt: { gt: new Date() } },
        data: { activeStoreId: storeId, usedAt: new Date() },
      });
      if (changed.count !== 1)
        throw new NotFoundException('Staff session not found.', {
          errorCode: 'INVALID_ACCESS_TOKEN',
        });
      if (platformAccess)
        await this.audit(tx, {
          action: AuditAction.PLATFORM_ADMIN_STORE_ACCESS,
          actorUserId: userId,
          storeId,
          targetType: 'store',
          targetId: storeId,
          requestId,
          metadata: { slug: store.slug },
        });
      return store;
    });
  }

  private requireStore(tx: Prisma.TransactionClient, storeId: string) {
    return tx.store
      .findUnique({ where: { id: storeId }, select: { ...storeSelect, status: true } })
      .then((store) => {
        if (!store) throw new NotFoundException('Store not found.', { errorCode: 'NOT_FOUND' });
        if (store.status !== 'ACTIVE')
          throw new ConflictException('Store is suspended.', { errorCode: 'STORE_SUSPENDED' });
        return store;
      });
  }

  private isUniqueConflict(error: unknown): boolean {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
  }

  recordAudit<K extends AuditAction>(
    tx: Prisma.TransactionClient,
    entry: {
      action: K;
      actorUserId: string | null;
      storeId: string | null;
      targetType: string;
      targetId: string | null;
      requestId: string | null;
      metadata: AuditMetadataByAction[K];
    },
  ) {
    const allowed = new Set(auditMetadataKeys[entry.action]);
    for (const key of Object.keys(entry.metadata)) {
      if (!allowed.has(key))
        throw new Error(`Audit metadata key is not allowed for ${entry.action}.`);
    }
    return tx.auditLog.create({ data: entry });
  }

  private audit<K extends AuditAction>(
    tx: Prisma.TransactionClient,
    entry: {
      action: K;
      actorUserId: string | null;
      storeId: string | null;
      targetType: string;
      targetId: string | null;
      requestId: string | null;
      metadata: AuditMetadataByAction[K];
    },
  ) {
    return this.recordAudit(tx, entry);
  }
}
