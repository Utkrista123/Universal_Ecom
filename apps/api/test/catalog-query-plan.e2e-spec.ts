import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { TenantContextService } from '../src/common/tenancy/tenant-context.js';
import { AppConfigService } from '../src/config/config.service.js';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { TenantDbService } from '../src/infra/database/tenant-db.service.js';
import { PrismaService } from '../src/infra/database/prisma.service.js';
import { StorefrontCatalogService } from '../src/modules/catalog/storefront-catalog.service.js';
import type { StoreProfile } from '../src/modules/stores/store-profile.js';
import { closeTestApp, createTestApp } from './support/create-test-app.js';
import { cleanupStoresById, createTestStoreFixture } from './support/store-fixtures.js';

interface CapturedQuery {
  query: string;
  params: string;
  duration: number;
}

interface PlanNode {
  [key: string]: unknown;
  'Node Type'?: string;
  'Relation Name'?: string;
  'Actual Rows'?: number;
  Plans?: PlanNode[];
}

const targetProductCount = 5_000;
const secondStoreProductCount = 600;

function planNodes(value: unknown): PlanNode[] {
  if (!value || typeof value !== 'object') return [];
  const node = value as PlanNode;
  return [node, ...(node.Plans ?? []).flatMap(planNodes)];
}

function planPayload(rows: Array<Record<string, unknown>>): PlanNode[] {
  expect(rows.length, 'EXPLAIN JSON should return one row').toBeGreaterThan(0);
  const raw = rows[0]!;
  const payload = raw['QUERY PLAN'] ?? Object.values(raw)[0];
  const normalized = Array.isArray(payload) ? payload : [payload];
  const plan = normalized[0];
  if (!plan || typeof plan !== 'object') throw new Error('EXPLAIN JSON plan was missing.');
  const root = (plan as { Plan?: PlanNode }).Plan;
  if (!root) throw new Error('EXPLAIN JSON root node was missing.');
  return planNodes(root);
}

function relationNodes(
  nodes: PlanNode[],
  relation: 'products' | 'variants' | 'categories' | 'product_slugs' | 'product_images',
) {
  return nodes.filter((node) => node['Relation Name'] === relation);
}

function assertCatalogPlan(label: string, nodes: PlanNode[]): void {
  for (const relation of [
    'products',
    'variants',
    'categories',
    'product_slugs',
    'product_images',
  ] as const) {
    const relationNodesFound = relationNodes(nodes, relation);
    if (relation === 'products' || relation === 'variants') {
      const fullScans = relationNodesFound.filter((node) =>
        String(node['Node Type'] ?? '').includes('Seq Scan'),
      );
      expect(fullScans, `${label}: unexpected full scan of ${relation}`).toHaveLength(0);
    }

    const actualRows = relationNodesFound.reduce(
      (total, node) => total + (node['Actual Rows'] ?? 0),
      0,
    );
    expect(actualRows, `${label}: bounded rows read from ${relation}`).toBeLessThanOrEqual(250);
  }
}

function explainSelects(rows: Array<Record<string, unknown>>, label: string): PlanNode[] {
  const nodes = planPayload(rows);
  assertCatalogPlan(label, nodes);
  return nodes;
}

describe('catalog query plans (test database)', () => {
  vi.setConfig({ testTimeout: 180_000 });

  let app: NestExpressApplication | undefined;
  let capture: PrismaClient<'query'>;
  let targetStoreId: string;
  let secondStoreId: string;
  let targetStoreSlug: string;
  let targetCategoryId: string;
  let targetCategorySlug: string;
  let targetProductSlug: string;
  let targetSku: string;
  let targetProductId: string;
  let capturedQueries: CapturedQuery[] = [];
  const storeIds: string[] = [];

  beforeAll(async () => {
    const testApp = await createTestApp();
    app = testApp;
    const databaseUrl = testApp.get(AppConfigService).settings.TEST_DATABASE_URL;
    if (!databaseUrl) throw new Error('TEST_DATABASE_URL is required.');

    capture = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl }),
      log: [{ emit: 'event', level: 'query' }],
    }) as PrismaClient<'query'>;
    capture.$on('query', (event) => {
      capturedQueries.push({
        query: event.query,
        params: event.params,
        duration: event.duration,
      });
    });

    const marker = randomUUID().replaceAll('-', '').slice(0, 12);
    try {
      const target = await createTestStoreFixture(capture as unknown as PrismaService);
      targetStoreId = target.id;
      targetStoreSlug = target.slug;
      storeIds.push(targetStoreId);

      const second = await createTestStoreFixture(capture as unknown as PrismaService);
      secondStoreId = second.id;
      storeIds.push(secondStoreId);

      const targetCategories = await capture.category.createMany({
        data: Array.from({ length: 20 }, (_, index) => ({
          storeId: targetStoreId,
          name: `Query Plan Category ${index}`,
          slug: `qp-category-${marker}-${index}`,
          position: index,
        })),
      });
      expect(targetCategories.count).toBe(20);
      const categoryRows = await capture.category.findMany({
        where: { storeId: targetStoreId },
        select: { id: true, slug: true },
        orderBy: { position: 'asc' },
      });
      targetCategoryId = categoryRows[0]!.id;
      targetCategorySlug = categoryRows[0]!.slug;

      await capture.category.createMany({
        data: Array.from({ length: 5 }, (_, index) => ({
          storeId: secondStoreId,
          name: `Second Category ${index}`,
          slug: `qp-second-category-${marker}-${index}`,
          position: index,
        })),
      });
      const secondCategory = await capture.category.findFirstOrThrow({
        where: { storeId: secondStoreId },
        select: { id: true },
      });

      const createCatalogRows = async (
        storeId: string,
        categoryId: string,
        count: number,
        prefix: string,
      ) => {
        const plannedVariants = new Map<
          string,
          {
            variants: Array<{
              id: string;
              storeId: string;
              productId: string;
              title: string;
              sku: string;
              priceAmount: number;
              compareAtAmount: number;
              trackStock: true;
              status: 'ACTIVE' | 'INACTIVE';
            }>;
            inventory: Array<{
              storeId: string;
              variantId: string;
              quantityOnHand: number;
              allowBackorder: false;
              lowStockThreshold: 2;
            }>;
          }
        >();

        for (let chunkStart = 0; chunkStart < count; chunkStart += 500) {
          const chunkEnd = Math.min(chunkStart + 500, count);
          const products = [];
          const slugs = [];
          for (let index = chunkStart; index < chunkEnd; index += 1) {
            const productId = randomUUID();
            const slug = `${prefix}-product-${String(index).padStart(5, '0')}`;
            const status =
              index % 10 === 0
                ? ('DRAFT' as const)
                : index % 17 === 0
                  ? ('ARCHIVED' as const)
                  : ('ACTIVE' as const);
            const price = index % 100 === 0 ? 10_000 : 1_000 + (index % 500) * 100;
            const variants = [
              {
                id: randomUUID(),
                storeId,
                productId,
                title: 'A',
                sku: `${prefix}-SKU-${String(index).padStart(5, '0')}-A`,
                priceAmount: price,
                compareAtAmount: price + 500,
                trackStock: true as const,
                status:
                  index % 23 === 0 || index % 29 === 0
                    ? ('INACTIVE' as const)
                    : ('ACTIVE' as const),
              },
              ...(storeId === targetStoreId && index % 100 === 0
                ? [
                    {
                      id: randomUUID(),
                      storeId,
                      productId,
                      title: 'B',
                      sku: `${prefix}-SKU-${String(index).padStart(5, '0')}-B`,
                      priceAmount: price,
                      compareAtAmount: price + 500,
                      trackStock: true as const,
                      status: 'ACTIVE' as const,
                    },
                  ]
                : []),
            ];
            const activePrices = variants
              .filter((variant) => variant.status === 'ACTIVE')
              .map((variant) => variant.priceAmount);
            const lowestActiveVariantPrice =
              activePrices.length === 0 ? null : Math.min(...activePrices);
            plannedVariants.set(productId, {
              variants,
              inventory: variants.map((variant) => ({
                storeId,
                variantId: variant.id,
                quantityOnHand: index % 31 === 0 ? 0 : 20,
                allowBackorder: false as const,
                lowStockThreshold: 2,
              })),
            });
            products.push({
              id: productId,
              storeId,
              categoryId,
              title: `${prefix} Product ${String(index).padStart(5, '0')}`,
              slug,
              description: `Query plan fixture ${prefix} ${index}`,
              lowestActiveVariantPrice,
              status,
              archivedAt: status === 'ARCHIVED' ? new Date('2025-01-01T00:00:00Z') : null,
              createdAt: new Date(Date.now() - (count - index) * 60_000),
              updatedAt: new Date(Date.now() - (count - index) * 60_000),
            });
            slugs.push({ storeId, productId, slug });
          }
          await capture.product.createMany({ data: products });
          await capture.productSlug.createMany({ data: slugs });
        }

        const productRows = await capture.product.findMany({
          where: { storeId },
          select: { id: true, slug: true },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        });

        for (let chunkStart = 0; chunkStart < productRows.length; chunkStart += 500) {
          const chunk = productRows.slice(chunkStart, chunkStart + 500);
          const variants = [];
          const inventory = [];
          for (const product of chunk) {
            const planned = plannedVariants.get(product.id);
            if (!planned) throw new Error(`Missing planned variants for product ${product.id}.`);
            variants.push(...planned.variants);
            inventory.push(...planned.inventory);
          }
          await capture.variant.createMany({ data: variants });
          await capture.inventoryLevel.createMany({ data: inventory });
        }
      };

      await createCatalogRows(targetStoreId, targetCategoryId, targetProductCount, `qp-${marker}`);
      await createCatalogRows(
        secondStoreId,
        secondCategory.id,
        secondStoreProductCount,
        `qp-second-${marker}`,
      );

      const targetProduct = await capture.product.findFirstOrThrow({
        where: {
          storeId: targetStoreId,
          status: 'ACTIVE',
          archivedAt: null,
          variants: { some: { status: 'ACTIVE' } },
          slugs: { some: {} },
        },
        select: {
          id: true,
          slug: true,
          variants: {
            where: { status: 'ACTIVE' },
            orderBy: [{ sku: 'asc' }],
            take: 1,
            select: { sku: true },
          },
        },
        orderBy: [{ slug: 'asc' }],
      });
      targetProductSlug = targetProduct.slug;
      targetProductId = targetProduct.id;
      const targetVisibleVariant = targetProduct.variants[0];
      if (!targetVisibleVariant) throw new Error('Visible fixture product has no active variant.');
      targetSku = targetVisibleVariant.sku;

      const publicProduct = await capture.product.findFirst({
        where: {
          storeId: targetStoreId,
          slug: targetProductSlug,
          status: 'ACTIVE',
          archivedAt: null,
          variants: { some: { status: 'ACTIVE' } },
        },
        select: {
          id: true,
          slug: true,
          status: true,
          archivedAt: true,
          slugs: { where: { slug: targetProductSlug }, select: { slug: true } },
          variants: {
            where: { status: 'ACTIVE' },
            select: { id: true, sku: true, status: true },
          },
        },
      });
      expect(publicProduct).not.toBeNull();
      expect(publicProduct?.id).toBe(targetProductId);
      expect(publicProduct?.slugs.map(({ slug }) => slug)).toContain(targetProductSlug);
      expect(publicProduct?.variants.some(({ sku }) => sku === targetSku)).toBe(true);

      await capture.$executeRawUnsafe('ANALYZE "products"');
      await capture.$executeRawUnsafe('ANALYZE "variants"');
      await capture.$executeRawUnsafe('ANALYZE "categories"');
      await capture.$executeRawUnsafe('ANALYZE "product_slugs"');
      await capture.$executeRawUnsafe('ANALYZE "inventory_levels"');
      await capture.$executeRawUnsafe('ANALYZE "product_images"');
      await capture.$executeRawUnsafe('ANALYZE "product_options"');
      await capture.$executeRawUnsafe('ANALYZE "product_option_values"');
      await capture.$executeRawUnsafe('ANALYZE "variant_option_values"');

      expect(await capture.product.count({ where: { storeId: targetStoreId } })).toBe(
        targetProductCount,
      );
      expect(await capture.product.count({ where: { storeId: secondStoreId } })).toBe(
        secondStoreProductCount,
      );
      expect(await capture.productSlug.count({ where: { storeId: targetStoreId } })).toBe(
        targetProductCount,
      );
      expect(await capture.productSlug.count({ where: { storeId: secondStoreId } })).toBe(
        secondStoreProductCount,
      );

      const storeSlugRows = await capture.$queryRawUnsafe<Array<{ count: number }>>(
        `SELECT count(*)::int AS count
         FROM "stores"
         WHERE "id" = $1
           AND "slug" ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'`,
        targetStoreId,
      );
      expect(storeSlugRows[0]?.count).toBe(1);

      const categorySlugRows = await capture.$queryRawUnsafe<Array<{ count: number }>>(
        `SELECT count(*)::int AS count
         FROM "categories"
         WHERE "store_id" = $1
           AND "slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`,
        targetStoreId,
      );
      expect(categorySlugRows[0]?.count).toBe(20);

      const productSlugRows = await capture.$queryRawUnsafe<Array<{ count: number }>>(
        `SELECT count(*)::int AS count
         FROM "products"
         WHERE "store_id" = $1
           AND "slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
           AND char_length("slug") <= 120`,
        targetStoreId,
      );
      expect(productSlugRows[0]?.count).toBe(targetProductCount);

      const missingSlugRows = await capture.$queryRawUnsafe<Array<{ count: number }>>(
        `SELECT count(*)::int AS count
         FROM "products" p
         LEFT JOIN "product_slugs" ps
           ON ps."store_id" = p."store_id"
          AND ps."product_id" = p."id"
          AND ps."slug" = p."slug"
         WHERE p."store_id" = $1
           AND ps."id" IS NULL`,
        targetStoreId,
      );
      expect(missingSlugRows[0]?.count).toBe(0);

      const lowestPriceMismatches = await capture.$queryRawUnsafe<Array<{ count: number }>>(
        `SELECT count(*)::int AS count
         FROM "products" p
         LEFT JOIN (
           SELECT "store_id", "product_id", min("price_amount") AS "lowest_price"
           FROM "variants"
           WHERE "status" = 'ACTIVE'
           GROUP BY "store_id", "product_id"
         ) v
           ON v."store_id" = p."store_id"
          AND v."product_id" = p."id"
         WHERE p."store_id" = $1
           AND p."lowest_active_variant_price" IS DISTINCT FROM v."lowest_price"`,
        targetStoreId,
      );
      expect(lowestPriceMismatches[0]?.count).toBe(0);

      const invalidVariants = await capture.$queryRawUnsafe<Array<{ count: number }>>(
        `SELECT count(*)::int AS count
         FROM "variants"
         WHERE "store_id" = $1
           AND (
             "price_amount" < 0
             OR btrim("title") = ''
             OR char_length("sku") > 120
             OR btrim("sku") = ''
             OR ("compare_at_amount" IS NOT NULL AND "compare_at_amount" < "price_amount")
           )`,
        targetStoreId,
      );
      expect(invalidVariants[0]?.count).toBe(0);

      const secondStoreSlugRows = await capture.$queryRawUnsafe<Array<{ count: number }>>(
        `SELECT count(*)::int AS count
         FROM "stores"
         WHERE "id" = $1
           AND "slug" ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'`,
        secondStoreId,
      );
      expect(secondStoreSlugRows[0]?.count).toBe(1);

      const secondCategorySlugRows = await capture.$queryRawUnsafe<Array<{ count: number }>>(
        `SELECT count(*)::int AS count
         FROM "categories"
         WHERE "store_id" = $1
           AND "slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`,
        secondStoreId,
      );
      expect(secondCategorySlugRows[0]?.count).toBe(5);

      const secondMissingSlugRows = await capture.$queryRawUnsafe<Array<{ count: number }>>(
        `SELECT count(*)::int AS count
         FROM "products" p
         LEFT JOIN "product_slugs" ps
           ON ps."store_id" = p."store_id"
          AND ps."product_id" = p."id"
          AND ps."slug" = p."slug"
         WHERE p."store_id" = $1
           AND ps."id" IS NULL`,
        secondStoreId,
      );
      expect(secondMissingSlugRows[0]?.count).toBe(0);

      const secondLowestPriceMismatches = await capture.$queryRawUnsafe<Array<{ count: number }>>(
        `SELECT count(*)::int AS count
         FROM "products" p
         LEFT JOIN (
           SELECT "store_id", "product_id", min("price_amount") AS "lowest_price"
           FROM "variants"
           WHERE "status" = 'ACTIVE'
           GROUP BY "store_id", "product_id"
         ) v
           ON v."store_id" = p."store_id"
          AND v."product_id" = p."id"
         WHERE p."store_id" = $1
           AND p."lowest_active_variant_price" IS DISTINCT FROM v."lowest_price"`,
        secondStoreId,
      );
      expect(secondLowestPriceMismatches[0]?.count).toBe(0);

      const archiveConsistency = await capture.$queryRawUnsafe<Array<{ count: number }>>(
        `SELECT count(*)::int AS count
         FROM "products"
         WHERE "store_id" IN ($1, $2)
           AND (
             ("status" = 'ARCHIVED') <> ("archived_at" IS NOT NULL)
             OR btrim("title") = ''
           )`,
        targetStoreId,
        secondStoreId,
      );
      expect(archiveConsistency[0]?.count).toBe(0);

      const invalidSecondVariants = await capture.$queryRawUnsafe<Array<{ count: number }>>(
        `SELECT count(*)::int AS count
         FROM "variants"
         WHERE "store_id" = $1
           AND (
             "price_amount" < 0
             OR btrim("title") = ''
             OR char_length("sku") > 120
             OR btrim("sku") = ''
             OR ("compare_at_amount" IS NOT NULL AND "compare_at_amount" < "price_amount")
           )`,
        secondStoreId,
      );
      expect(invalidSecondVariants[0]?.count).toBe(0);
    } catch (error) {
      if (storeIds.length) {
        try {
          if (app) await cleanupStoresById(app.get(PrismaService), storeIds);
          storeIds.length = 0;
        } catch (cleanupError) {
          throw new Error('Catalog query-plan setup failed and fixture cleanup also failed.', {
            cause: cleanupError,
          });
        } finally {
          await capture.$disconnect();
          if (app) await closeTestApp(app);
          app = undefined;
        }
      } else {
        await capture.$disconnect();
        if (app) await closeTestApp(app);
        app = undefined;
      }
      throw error;
    }
  });

  afterAll(async () => {
    try {
      if (app && storeIds.length) await cleanupStoresById(app.get(PrismaService), storeIds);
    } finally {
      await capture?.$disconnect();
      await closeTestApp(app);
    }
  });

  async function captureAndExplain(
    label: string,
    operation: () => Promise<unknown>,
  ): Promise<unknown> {
    capturedQueries = [];
    const result = await operation();
    const selects = capturedQueries.filter((entry) => /^\s*SELECT\b/i.test(entry.query.trim()));
    expect(selects.length, `${label}: no Prisma SELECT query was captured`).toBeGreaterThan(0);

    for (const [index, entry] of selects.entries()) {
      let parameters: unknown[];
      try {
        const parsed: unknown = JSON.parse(entry.params);
        if (!Array.isArray(parsed)) throw new Error('Prisma params is not a JSON array.');
        parameters = parsed;
      } catch (error) {
        throw new Error(`${label}: Prisma query parameters could not be parsed.`, { cause: error });
      }

      const select = entry.query.replace(/;+\s*$/u, '').trim();
      if (!/^SELECT\b/i.test(select)) throw new Error(`${label}: captured SQL was not a SELECT.`);
      const rows = await capture.$queryRawUnsafe<Array<Record<string, unknown>>>(
        `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${select}`,
        ...parameters,
      );
      explainSelects(rows, `${label} SELECT ${index + 1}`);
    }
    return result;
  }

  function targetProfile(): StoreProfile {
    return {
      id: targetStoreId,
      slug: targetStoreSlug,
      name: 'Query plan target',
      status: 'ACTIVE',
      currency: 'NPR',
      timezone: 'Asia/Kathmandu',
      defaultLocale: 'en',
      settings: {
        contactEmail: null,
        contactPhone: null,
        primaryColor: null,
        logoUrl: null,
        supportedLocales: ['en'],
        flatShippingAmount: 0,
        freeShippingThreshold: null,
        cashOnDeliveryEnabled: false,
      },
    };
  }

  it('uses bounded catalog plans for sorting, cursors, category, slug and variants', async () => {
    const tenantContext = new TenantContextService();
    const tenantDb = new TenantDbService(capture as unknown as PrismaService, tenantContext);
    const storefront = new StorefrontCatalogService(
      tenantDb,
      tenantContext,
      app!.get(AppConfigService),
    );

    const runInTenant = <T>(operation: () => T): T =>
      tenantContext.runWithContext(() => {
        tenantContext.setStore(targetProfile());
        return operation();
      });

    const newestFirst = await captureAndExplain('newest first page', () =>
      runInTenant(() => storefront.products({ sort: 'newest', limit: 20 })),
    );
    const newestCursor = (newestFirst as { nextCursor: string | null }).nextCursor;
    expect(newestCursor).not.toBeNull();
    await captureAndExplain('newest second page', () =>
      runInTenant(() => storefront.products({ sort: 'newest', limit: 20, cursor: newestCursor! })),
    );

    const ascFirst = await captureAndExplain('price low to high first page', () =>
      runInTenant(() => storefront.products({ sort: 'price_asc', limit: 20 })),
    );
    const ascCursor = (ascFirst as { nextCursor: string | null }).nextCursor;
    expect(ascCursor).not.toBeNull();
    await captureAndExplain('price low to high second page', () =>
      runInTenant(() => storefront.products({ sort: 'price_asc', limit: 20, cursor: ascCursor! })),
    );

    const descFirst = await captureAndExplain('price high to low first page', () =>
      runInTenant(() => storefront.products({ sort: 'price_desc', limit: 20 })),
    );
    const descCursor = (descFirst as { nextCursor: string | null }).nextCursor;
    expect(descCursor).not.toBeNull();
    await captureAndExplain('price high to low second page', () =>
      runInTenant(() =>
        storefront.products({ sort: 'price_desc', limit: 20, cursor: descCursor! }),
      ),
    );

    await captureAndExplain('category filter', () =>
      runInTenant(() =>
        storefront.products({
          sort: 'newest',
          limit: 20,
          category: targetCategorySlug,
        }),
      ),
    );

    await captureAndExplain('product by slug', () =>
      runInTenant(() => storefront.product(targetProductSlug)),
    );

    await captureAndExplain('variants by product', () =>
      capture.variant.findMany({
        where: { storeId: targetStoreId, productId: targetProductId, status: 'ACTIVE' },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { id: true, sku: true, priceAmount: true },
      }),
    );

    await captureAndExplain('SKU lookup', () =>
      capture.variant.findUnique({
        where: { storeId_sku: { storeId: targetStoreId, sku: targetSku } },
        select: { id: true, productId: true, sku: true },
      }),
    );
  });
});
