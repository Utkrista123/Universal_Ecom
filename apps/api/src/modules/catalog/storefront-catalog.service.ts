import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { TenantContextService } from '../../common/tenancy/tenant-context.js';
import { TenantDbService } from '../../infra/database/tenant-db.service.js';
import { AppConfigService } from '../../config/config.service.js';
import type { TenantDbClient } from '../../infra/database/tenant-db.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { z } from 'zod';
import type { storefrontProductListSchema } from './storefront-catalog.schemas.js';
import { signCursorPayload, verifyCursorPayload } from '../orders/order-cursor.js';

type ProductQuery = z.output<typeof storefrontProductListSchema>;

interface CategoryRow {
  id: string;
  parentId: string | null;
  name: string;
  slug: string;
  position: number;
}

interface StorefrontCategory {
  name: string;
  slug: string;
  children: StorefrontCategory[];
}

interface CategoryNode {
  name: string;
  slug: string;
  position: number;
  parentId: string | null;
  children: CategoryNode[];
}

function cursorScope(storeId: string, query: ProductQuery): string {
  return `catalog:${storeId}:${JSON.stringify({ sort: query.sort, category: query.category ?? null, search: query.search ?? null, minPrice: query.minPrice ?? null, maxPrice: query.maxPrice ?? null, inStock: query.inStock ?? null })}`;
}
function cursorEncode(
  row: { createdAt?: Date; price?: number; id: string },
  secret: string,
  scope: string,
): string {
  return signCursorPayload(Buffer.from(JSON.stringify(row)).toString('base64url'), secret, scope);
}
function cursorDecode(
  cursor: string | undefined,
  secret: string,
  scope: string,
): { createdAt?: Date; price?: number; id: string } | undefined {
  if (!cursor) return undefined;
  try {
    const value: unknown = JSON.parse(verifyCursorPayload(cursor, secret, scope));
    if (
      typeof value !== 'object' ||
      value === null ||
      !('id' in value) ||
      typeof value.id !== 'string' ||
      ('createdAt' in value &&
        (typeof value.createdAt !== 'string' || !Number.isFinite(Date.parse(value.createdAt)))) ||
      ('price' in value && (typeof value.price !== 'number' || !Number.isInteger(value.price))) ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.id)
    )
      throw new Error();
    return {
      id: value.id,
      createdAt: 'createdAt' in value ? new Date(value.createdAt as string) : undefined,
      price: 'price' in value ? (value.price as number) : undefined,
    };
  } catch {
    throw new BadRequestException('The product cursor is invalid.', {
      errorCode: 'INVALID_CURSOR',
    });
  }
}

function inStock(variant: {
  trackStock: boolean;
  inventoryLevel: { quantityOnHand: number } | null;
}): boolean {
  return !variant.trackStock || (variant.inventoryLevel?.quantityOnHand ?? 0) > 0;
}

function categoryTree(rows: CategoryRow[]) {
  const nodes = new Map<string, CategoryNode>();
  for (const row of rows) {
    nodes.set(row.id, {
      name: row.name,
      slug: row.slug,
      position: row.position,
      parentId: row.parentId,
      children: [],
    });
  }
  const roots: CategoryNode[] = [];
  for (const row of rows) {
    const node = nodes.get(row.id);
    if (!node) continue;
    if (row.parentId && nodes.has(row.parentId)) nodes.get(row.parentId)?.children.push(node);
    else roots.push(node);
  }
  const order = (items: CategoryNode[]): void => {
    items.sort(
      (first, second) =>
        first.position - second.position ||
        first.name.localeCompare(second.name) ||
        first.slug.localeCompare(second.slug),
    );
    for (const item of items) order(item.children);
  };
  order(roots);
  const present = (items: CategoryNode[]): StorefrontCategory[] =>
    items.map(({ name, slug, children }) => ({ name, slug, children: present(children) }));
  return present(roots);
}

@Injectable()
export class StorefrontCatalogService {
  constructor(
    private readonly tenantDb: TenantDbService,
    private readonly tenantContext: TenantContextService,
    private readonly config: AppConfigService,
  ) {}

  private get db(): TenantDbClient {
    return this.tenantDb.db;
  }

  private get currency(): string {
    return this.tenantContext.requireStore().currency;
  }

  async categories() {
    const rows = await this.db.category.findMany({
      orderBy: [{ position: 'asc' }, { name: 'asc' }, { id: 'asc' }],
      select: { id: true, parentId: true, name: true, slug: true, position: true },
    });
    return categoryTree(rows);
  }

  async products(query: ProductQuery) {
    const storeId = this.tenantContext.requireStore().id;
    const secret = this.config.settings.ORDER_CONFIRMATION_SECRET;
    const scope = cursorScope(storeId, query);
    let cursor: ReturnType<typeof cursorDecode>;
    try {
      cursor = cursorDecode(query.cursor, secret, scope);
    } catch {
      throw new BadRequestException('The product cursor is invalid.', {
        errorCode: 'INVALID_CURSOR',
      });
    }
    let categoryIds: string[] | undefined;
    if (query.category) {
      const rows = await this.db.category.findMany({
        select: { id: true, parentId: true, slug: true },
      });
      const root = rows.find((category) => category.slug === query.category);
      if (!root) return { items: [], nextCursor: null };
      categoryIds = rows
        .filter((category) => this.isDescendantOrSelf(category, root.id, rows))
        .map((category) => category.id);
    }

    const hasStockFilter = {
      OR: [{ trackStock: false }, { inventoryLevel: { is: { quantityOnHand: { gt: 0 } } } }],
    };
    const priceAmount = {
      ...(query.minPrice === undefined ? {} : { gte: query.minPrice }),
      ...(query.maxPrice === undefined ? {} : { lte: query.maxPrice }),
    };
    const variantFilter = {
      status: 'ACTIVE' as const,
      ...(Object.keys(priceAmount).length === 0 ? {} : { priceAmount }),
      ...(query.inStock === true ? { AND: [hasStockFilter] } : {}),
    } satisfies Prisma.VariantWhereInput;
    const stockProductFilter: Prisma.ProductWhereInput =
      query.inStock === false
        ? {
            variants: {
              some: { status: 'ACTIVE' },
              none: { status: 'ACTIVE', AND: [hasStockFilter] },
            },
          }
        : {};
    const where: Prisma.ProductWhereInput = {
      status: 'ACTIVE' as const,
      archivedAt: null,
      ...(categoryIds ? { categoryId: { in: categoryIds } } : {}),
      ...(query.search ? { title: { contains: query.search, mode: 'insensitive' as const } } : {}),
      variants: { some: variantFilter },
      ...stockProductFilter,
      ...(query.sort === 'price_asc' || query.sort === 'price_desc'
        ? { lowestActiveVariantPrice: { not: null } }
        : {}),
      ...(cursor
        ? query.sort === 'newest'
          ? {
              OR: [
                { createdAt: { lt: cursor.createdAt } },
                { createdAt: cursor.createdAt, id: { lt: cursor.id } },
              ],
            }
          : {
              OR:
                query.sort === 'price_asc'
                  ? [
                      { lowestActiveVariantPrice: { gt: cursor.price } },
                      { lowestActiveVariantPrice: cursor.price, id: { gt: cursor.id } },
                    ]
                  : [
                      { lowestActiveVariantPrice: { lt: cursor.price } },
                      { lowestActiveVariantPrice: cursor.price, id: { lt: cursor.id } },
                    ],
            }
        : {}),
    };
    const orderBy: Prisma.ProductOrderByWithRelationInput[] =
      query.sort === 'newest'
        ? [{ createdAt: 'desc' }, { id: 'desc' }]
        : [
            { lowestActiveVariantPrice: query.sort === 'price_asc' ? 'asc' : 'desc' },
            { id: query.sort === 'price_asc' ? 'asc' : 'desc' },
          ];
    const rows = await this.db.product.findMany({
      where,
      orderBy,
      take: query.limit + 1,
      include: {
        category: { select: { slug: true } },
        images: {
          orderBy: [{ position: 'asc' }, { id: 'asc' }],
          take: 1,
          select: { url: true, altText: true },
        },
        variants: {
          where: { status: 'ACTIVE' },
          orderBy: [{ priceAmount: 'asc' }, { id: 'asc' }],
          include: { inventoryLevel: { select: { quantityOnHand: true } } },
        },
      },
    });
    const hasMore = rows.length > query.limit;
    const items = rows.slice(0, query.limit).map((product) => {
      const prices = product.variants.map((variant) => variant.priceAmount);
      const lowest = product.variants[0];
      return {
        id: product.id,
        title: product.title,
        slug: product.slug,
        primaryImage: product.images[0] ?? null,
        priceRange: {
          min: this.money(Math.min(...prices)),
          max: this.money(Math.max(...prices)),
          compareAt:
            lowest?.compareAtAmount === null || lowest?.compareAtAmount === undefined
              ? null
              : this.money(lowest.compareAtAmount),
        },
        inStock: product.variants.some(inStock),
        categorySlug: product.category?.slug ?? null,
        cursorAt: product.createdAt,
        cursorPrice: product.lowestActiveVariantPrice ?? undefined,
      };
    });
    const last = items.at(-1);
    return {
      items: items.map(({ cursorAt: _cursorAt, ...item }) => item),
      nextCursor:
        hasMore && last
          ? cursorEncode(
              query.sort === 'newest'
                ? { createdAt: last.cursorAt, id: last.id }
                : { price: last.cursorPrice, id: last.id },
              secret,
              scope,
            )
          : null,
    };
  }

  async product(slug: string) {
    const product = await this.db.product.findFirst({
      where: { slug, status: 'ACTIVE', archivedAt: null },
      select: {
        id: true,
        title: true,
        slug: true,
        description: true,
        seoTitle: true,
        seoDescription: true,
        attributes: true,
        categoryId: true,
        options: {
          orderBy: [{ position: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            name: true,
            position: true,
            values: {
              orderBy: [{ position: 'asc' }, { id: 'asc' }],
              select: { id: true, value: true, position: true },
            },
          },
        },
        images: {
          orderBy: [{ position: 'asc' }, { id: 'asc' }],
          select: { url: true, altText: true },
        },
        variants: {
          where: { status: 'ACTIVE' },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            title: true,
            sku: true,
            priceAmount: true,
            compareAtAmount: true,
            trackStock: true,
            inventoryLevel: { select: { quantityOnHand: true } },
            optionValues: { select: { optionValueId: true } },
          },
        },
      },
    });
    if (!product) {
      const historical = await this.db.productSlug.findFirst({
        where: { slug },
        include: {
          product: {
            select: {
              slug: true,
              status: true,
              archivedAt: true,
              variants: {
                where: { status: 'ACTIVE' },
                take: 1,
                select: { id: true },
              },
            },
          },
        },
      });
      if (
        !historical ||
        historical.product.status !== 'ACTIVE' ||
        historical.product.archivedAt ||
        historical.product.variants.length === 0
      )
        throw this.notFound();
      return { redirect: { slug: historical.product.slug } };
    }
    if (!product || product.variants.length === 0) throw this.notFound();
    const rows = await this.db.category.findMany({
      select: { id: true, parentId: true, name: true, slug: true, position: true },
    });
    const byId = new Map(rows.map((category) => [category.id, category]));
    const ancestors: { name: string; slug: string }[] = [];
    let categoryId = product.categoryId;
    const visited = new Set<string>();
    while (categoryId) {
      if (visited.has(categoryId)) break;
      visited.add(categoryId);
      const category = byId.get(categoryId);
      if (!category) break;
      ancestors.unshift({ name: category.name, slug: category.slug });
      categoryId = category.parentId;
    }
    const usedValueIds = new Set(
      product.variants.flatMap((variant) =>
        variant.optionValues.map(({ optionValueId }) => optionValueId),
      ),
    );
    return {
      id: product.id,
      title: product.title,
      slug: product.slug,
      description: product.description,
      seoTitle: product.seoTitle,
      seoDescription: product.seoDescription,
      attributes: product.attributes as Record<string, string | number | boolean>,
      options: product.options
        .map((option) => ({
          ...option,
          values: option.values.filter(({ id }) => usedValueIds.has(id)),
        }))
        .filter((option) => option.values.length > 0),
      images: product.images,
      variants: product.variants.map((variant) => ({
        id: variant.id,
        title: variant.title,
        sku: variant.sku,
        price: this.money(variant.priceAmount),
        compareAt: variant.compareAtAmount === null ? null : this.money(variant.compareAtAmount),
        inStock: inStock(variant),
        optionValueIds: variant.optionValues.map(({ optionValueId }) => optionValueId),
      })),
      category: ancestors,
    };
  }

  private money(amount: number) {
    return { amount, currency: this.currency };
  }

  private isDescendantOrSelf(
    category: { id: string; parentId: string | null },
    rootId: string,
    rows: { id: string; parentId: string | null }[],
  ): boolean {
    const byId = new Map(rows.map((row) => [row.id, row]));
    let current: { id: string; parentId: string | null } | undefined = category;
    const visited = new Set<string>();
    while (current) {
      if (current.id === rootId) return true;
      if (visited.has(current.id)) return false;
      visited.add(current.id);
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
    return false;
  }

  private notFound(): NotFoundException {
    return new NotFoundException('Product not found.', { errorCode: 'NOT_FOUND' });
  }
}
