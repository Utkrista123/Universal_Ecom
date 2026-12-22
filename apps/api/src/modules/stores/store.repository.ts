// ALLOWED_UNSCOPED_DB_ACCESS: looks up a store before the store is known; chunk 4c will allowlist this file in the lint rule.
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infra/database/prisma.service.js';
import type { StoreProfile } from './store-profile.js';

export interface ResolvedStoreKey {
  keyId: string;
  lastUsedAt: Date | null;
  store: StoreProfile;
}

@Injectable()
export class StoreResolverRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findByKeyHash(hash: string): Promise<ResolvedStoreKey | null> {
    const apiKey = await this.prisma.storeApiKey.findFirst({
      where: { keyHash: hash, revokedAt: null },
      select: {
        id: true,
        lastUsedAt: true,
        store: {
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
    });

    if (!apiKey) return null;

    return {
      keyId: apiKey.id,
      lastUsedAt: apiKey.lastUsedAt,
      store: {
        id: apiKey.store.id,
        slug: apiKey.store.slug,
        name: apiKey.store.name,
        status: apiKey.store.status,
        currency: apiKey.store.currency,
        timezone: apiKey.store.timezone,
        defaultLocale: apiKey.store.defaultLocale,
        settings: apiKey.store.settings ?? {
          contactEmail: null,
          contactPhone: null,
          primaryColor: null,
          logoUrl: null,
          supportedLocales: ['en'],
          flatShippingAmount: 0,
          freeShippingThreshold: null,
          cashOnDeliveryEnabled: false,
        },
      },
    };
  }

  async touchLastUsed(keyId: string): Promise<void> {
    await this.prisma.storeApiKey.update({
      where: { id: keyId },
      data: { lastUsedAt: new Date() },
      select: { id: true },
    });
  }
}
