import { Injectable } from '@nestjs/common';
import {
  TenantDbService,
  type TenantDbTransactionClient,
} from '../../infra/database/tenant-db.service.js';

import { PurchasingError, type LineIssue } from '../../common/purchasing-error.js';
export type StockDeductionLine = Pick<
  PurchasingVariant,
  'variantId' | 'productTitle' | 'trackStock'
> & { quantity: number };
export interface PurchasingVariant {
  variantId: string;
  productTitle: string;
  productSlug: string;
  variantTitle: string;
  sku: string;
  imageUrl: string | null;
  priceAmount: number;
  trackStock: boolean;
  quantityOnHand: number | null;
  purchasable: boolean;
}

export interface StockRestockLine {
  variantId: string | null;
  quantity: number;
}
export class RestockFailure extends Error {
  constructor(readonly variantId: string) {
    super('Order restock failed');
  }
}

@Injectable()
export class CatalogPurchasingService {
  constructor(private readonly tenantDb: TenantDbService) {}
  async incrementStock(
    lines: readonly StockRestockLine[],
    tx: TenantDbTransactionClient,
  ): Promise<void> {
    const quantities = new Map<string, number>();
    for (const { variantId, quantity } of lines) {
      if (variantId === null) continue;
      if (!Number.isSafeInteger(quantity) || quantity < 1) throw new RestockFailure(variantId);
      quantities.set(variantId, (quantities.get(variantId) ?? 0) + quantity);
    }
    const variants = await tx.variant.findMany({
      where: { id: { in: [...quantities.keys()] } },
      select: { id: true, trackStock: true },
    });
    const tracked = new Map(variants.map((v) => [v.id, v.trackStock]));
    for (const [variantId, quantity] of [...quantities].sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    )) {
      if (!tracked.has(variantId)) throw new RestockFailure(variantId);
      if (!tracked.get(variantId)) continue;
      const changed = await tx.inventoryLevel.updateMany({
        where: { variantId },
        data: { quantityOnHand: { increment: quantity } },
      });
      if (changed.count !== 1) throw new RestockFailure(variantId);
    }
  }

  async decrementStock(
    lines: readonly StockDeductionLine[],
    tx: TenantDbTransactionClient,
  ): Promise<void> {
    const failures: LineIssue[] = [];
    for (const { variantId, productTitle, quantity, trackStock } of [...lines].sort((a, b) =>
      a.variantId < b.variantId ? -1 : a.variantId > b.variantId ? 1 : 0,
    )) {
      if (!trackStock) continue;
      if (!Number.isSafeInteger(quantity) || quantity < 1)
        throw new Error('Invalid stock deduction');
      const result = await tx.inventoryLevel.updateMany({
        where: { variantId, quantityOnHand: { gte: quantity } },
        data: { quantityOnHand: { decrement: quantity } },
      });
      if (result.count !== 1) {
        // Only classify a failed conditional write. Never authorize a deduction from a read.
        const row = await tx.inventoryLevel.findFirst({
          where: { variantId },
          select: { quantityOnHand: true },
        });
        failures.push({
          variantId,
          productTitle,
          issue: row?.quantityOnHand ? 'INSUFFICIENT_STOCK' : 'OUT_OF_STOCK',
        });
      }
    }
    if (failures.length) throw new PurchasingError(failures);
  }
  async getVariants(
    variantIds: readonly string[],
    tx?: TenantDbTransactionClient,
  ): Promise<Map<string, PurchasingVariant>> {
    const result = new Map<string, PurchasingVariant>();
    if (!variantIds.length) return result;
    const variants = await (tx ?? this.tenantDb.db).variant.findMany({
      where: { id: { in: [...variantIds] } },
      select: {
        id: true,
        title: true,
        sku: true,
        priceAmount: true,
        trackStock: true,
        status: true,
        inventoryLevel: { select: { quantityOnHand: true } },
        product: {
          select: {
            title: true,
            slug: true,
            status: true,
            archivedAt: true,
            images: {
              orderBy: [{ position: 'asc' }, { id: 'asc' }],
              take: 1,
              select: { url: true },
            },
          },
        },
      },
    });
    for (const v of variants) {
      const product = v.product;
      result.set(v.id, {
        variantId: v.id,
        productTitle: product.title,
        productSlug: product.slug,
        variantTitle: v.title,
        sku: v.sku,
        imageUrl: product.images[0]?.url ?? null,
        priceAmount: v.priceAmount,
        trackStock: v.trackStock,
        quantityOnHand: v.inventoryLevel?.quantityOnHand ?? null,
        purchasable:
          v.status === 'ACTIVE' && product.status === 'ACTIVE' && product.archivedAt === null,
      });
    }
    return result;
  }
}
