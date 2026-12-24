import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type {
  StoreApiKeyCreateInput,
  StoreApiKeyUncheckedCreateInput,
  StoreDomainCreateInput,
  StoreDomainUncheckedCreateInput,
  StoreSettingsCreateInput,
  CustomerSessionUncheckedCreateInput,
  CustomerUncheckedCreateInput,
} from '../../src/infra/database/db-types.js';
import type { TenantDbClient } from '../../src/infra/database/tenant-db.service.js';
import type { PrismaService } from '../../src/infra/database/prisma.service.js';
import type { StoreModelName } from '../../src/infra/database/scoped-client.js';
export interface TestStore {
  id: string;
  slug: string;
}

interface RowRequest {
  id?: string;
  identity?: { storeId: string; variantId: string; optionId: string };
  storeId: string;
  otherStoreId?: string;
  marker: string;
  useStoreFilter?: boolean;
}

export interface StoreOwnedFixture {
  freshMarker(): string;
  create(
    client: TenantDbClient,
    storeId: string,
    marker: string,
  ): Promise<{ id: string; expectedMarker: string }>;
  run(client: TenantDbClient, operation: string, request: RowRequest): Promise<unknown>;
  marker(client: TenantDbClient, id: string): Promise<string | null>;
  cleanup(client: TenantDbClient, storeId: string): Promise<void>;
  inspectUnscoped(client: PrismaService, id: string): Promise<{ storeId: string } | null>;
  cleanupUnscoped(client: PrismaService, id: string): Promise<void>;
  listUnscoped(client: PrismaService, storeId: string): Promise<{ id: string; storeId: string }[]>;
}

interface CatalogDelegate {
  create(args: Record<string, unknown>): Promise<unknown>;
  createMany(args: Record<string, unknown>): Promise<unknown>;
  findMany(args: Record<string, unknown>): Promise<unknown>;
  findFirst(args: Record<string, unknown>): Promise<unknown>;
  findUnique(args: Record<string, unknown>): Promise<unknown>;
  count(args: Record<string, unknown>): Promise<unknown>;
  aggregate(args: Record<string, unknown>): Promise<unknown>;
  groupBy(args: Record<string, unknown>): Promise<unknown>;
  update(args: Record<string, unknown>): Promise<unknown>;
  updateMany(args: Record<string, unknown>): Promise<unknown>;
  delete(args: Record<string, unknown>): Promise<unknown>;
  deleteMany(args: Record<string, unknown>): Promise<unknown>;
  upsert(args: Record<string, unknown>): Promise<unknown>;
}

function catalogDelegate(client: TenantDbClient, name: string): CatalogDelegate {
  // The model name is selected from a fixed list below; Prisma exposes the same operation shape.
  return Reflect.get(client, name) as CatalogDelegate;
}

function tenantFixture(
  model:
    | 'category'
    | 'product'
    | 'productSlug'
    | 'productImage'
    | 'variant'
    | 'inventoryLevel'
    | 'checkoutIdempotency'
    | 'orderEvent'
    | 'orderItem'
    | 'order'
    | 'cartItem'
    | 'cart'
    | 'orderCounter'
    | 'productOption'
    | 'productOptionValue',
  markerField: string,
  createData: (storeId: string, marker: string) => Record<string, unknown>,
  updateData: (marker: string) => Record<string, unknown>,
  prepare?: (client: TenantDbClient, storeId: string, marker: string) => Promise<void>,
  cleanParents?: (client: TenantDbClient, storeId: string, marker: string) => Promise<void>,
): StoreOwnedFixture {
  const delegateName = model;
  const createRow = async (client: TenantDbClient, storeId: string, marker: string) => {
    try {
      await prepare?.(client, storeId, marker);
      if (model === 'orderCounter') {
        return await client.orderCounter.findUniqueOrThrow({
          where: { storeId },
          select: { id: true },
        });
      }
      const result = await catalogDelegate(client, delegateName).create({
        data: { ...createData(storeId, marker), storeId },
        select: { id: true },
      });
      return result as { id: string };
    } catch (error) {
      await cleanupRows(client, storeId, marker);
      throw error;
    }
  };
  const cleanupRows = async (client: TenantDbClient, storeId: string, marker: string) => {
    // Each harness store belongs to one model check. Remove dependents before catalog parents.
    await client.checkoutIdempotency.deleteMany({ where: { storeId } });
    await client.orderEvent.deleteMany({ where: { storeId } });
    await client.orderItem.deleteMany({ where: { storeId } });
    await client.order.deleteMany({ where: { storeId } });
    await client.cartItem.deleteMany({ where: { storeId } });
    await client.cart.deleteMany({ where: { storeId } });
    if (model === 'orderCounter') await client.orderCounter.deleteMany({ where: { storeId } });
    await client.productImage.deleteMany({ where: { storeId } });
    await client.variantOptionValue.deleteMany({ where: { storeId } });
    await client.productOptionValue.deleteMany({ where: { storeId } });
    await client.productOption.deleteMany({ where: { storeId } });
    await client.inventoryLevel.deleteMany({ where: { storeId } });
    await client.variant.deleteMany({ where: { storeId } });
    await client.productSlug.deleteMany({ where: { storeId } });
    await client.product.deleteMany({ where: { storeId } });
    await client.category.deleteMany({ where: { storeId, parentId: { not: null } } });
    await client.category.deleteMany({ where: { storeId } });
    await cleanParents?.(client, storeId, marker);
  };
  const readMarker = async (client: TenantDbClient, id: string): Promise<string | null> => {
    const row = (await catalogDelegate(client, delegateName).findUnique({
      where: { id },
      select: { [markerField]: true },
    })) as Record<string, unknown> | null;
    return row ? String(row[markerField]) : null;
  };

  return {
    freshMarker,
    create: async (client, storeId, marker) => {
      const row = await createRow(client, storeId, marker);
      return { id: row.id, expectedMarker: (await readMarker(client, row.id)) ?? marker };
    },
    run: async (client, operation, requestData) => {
      const delegate = catalogDelegate(client, delegateName);
      const where = requestData.id ? { id: requestData.id } : { storeId: requestData.storeId };
      const data = createData(requestData.storeId, requestData.marker);
      switch (operation) {
        case 'findMany':
          return delegate.findMany({ where, select: { id: true, storeId: true } });
        case 'findFirst':
          return delegate.findFirst({ where, select: { id: true, storeId: true } });
        case 'findUnique':
          return delegate.findUnique({ where: { id: requestData.id ?? '' } });
        case 'count':
          return delegate.count({ where });
        case 'aggregate':
          return delegate.aggregate({ where, _count: { _all: true } });
        case 'groupBy':
          return delegate.groupBy({ where, by: ['storeId'], _count: { _all: true } });
        case 'update':
          return delegate.update({
            where: { id: requestData.id ?? '' },
            data: updateData(requestData.marker),
          });
        case 'updateMany':
          return delegate.updateMany({ where, data: updateData(requestData.marker) });
        case 'delete':
          return delegate.delete({ where: { id: requestData.id ?? '' } });
        case 'deleteMany':
          return delegate.deleteMany({ where });
        case 'upsert': {
          // The harness runs this create branch through the other store's client.
          // Build any parents in that same tenant; the facade stamps storeId here.
          const upsertStoreId = requestData.otherStoreId ?? requestData.storeId;
          await prepare?.(client, upsertStoreId, requestData.marker);
          return delegate.upsert({
            where: { id: requestData.id ?? '' },
            create: createData(upsertStoreId, requestData.marker),
            update: updateData(requestData.marker),
          });
        }
        case 'createMismatch':
          return delegate.create({ data: { ...data, storeId: requestData.otherStoreId } });
        case 'createManyMixed':
          return delegate.createMany({
            data: [
              { ...data, storeId: requestData.storeId },
              {
                ...createData(requestData.otherStoreId ?? '', `${requestData.marker}-other`),
                storeId: requestData.otherStoreId,
              },
            ],
          });
        case 'move':
          return delegate.update({
            where: { id: requestData.id ?? '' },
            data: { storeId: requestData.otherStoreId },
          });
        case 'relation':
          return delegate.create({
            data: { ...data, store: { connect: { id: requestData.storeId } } },
          });
        case 'nested':
          return delegate.create({
            data: { ...data, nested: { connect: { id: requestData.id ?? '' } } },
          });
        default:
          throw new Error(`Unknown ${model} test operation: ${operation}`);
      }
    },
    cleanup: async (client, storeId) => cleanupRows(client, storeId, ''),
    inspectUnscoped: async (client, id) =>
      catalogDelegate(client as unknown as TenantDbClient, delegateName).findUnique({
        where: { id },
        select: { storeId: true },
      }) as Promise<{ storeId: string } | null>,
    cleanupUnscoped: async (client, id) => {
      const scoped = client as unknown as TenantDbClient;
      await catalogDelegate(scoped, delegateName).deleteMany({ where: { id } });
    },
    listUnscoped: async (client, storeId) =>
      catalogDelegate(client as unknown as TenantDbClient, delegateName).findMany({
        where: { storeId },
        select: { id: true, storeId: true },
      }) as Promise<{ id: string; storeId: string }[]>,
    marker: readMarker,
  };
}

const freshMarker = () => `upsert-${randomUUID()}`;

function keyHash(marker: string): string {
  return createHash('sha256').update(marker).digest('hex');
}

function uniqueHost(): string {
  return `t-${randomBytes(6).toString('hex')}.localhost`;
}

function apiKeyData(marker: string) {
  const hash = keyHash(marker);
  return { name: marker, keyPrefix: hash.slice(0, 8), keyHash: hash };
}

const catalogParents = new Map<
  string,
  { productId: string; variantId?: string; optionId?: string; valueId?: string }
>();

function catalogParentKey(storeId: string, marker: string): string {
  return `${storeId}:${marker}`;
}

async function prepareCatalogProduct(
  client: TenantDbClient,
  storeId: string,
  marker: string,
): Promise<void> {
  const product = await client.product.create({
    data: {
      storeId,
      title: `isolation-fixture:${marker}`,
      slug: `fixture-${keyHash(marker).slice(0, 20)}`,
    },
    select: { id: true },
  });
  catalogParents.set(catalogParentKey(storeId, marker), { productId: product.id });
}

async function prepareCatalogVariant(
  client: TenantDbClient,
  storeId: string,
  marker: string,
): Promise<void> {
  await prepareCatalogProduct(client, storeId, marker);
  const parent = catalogParents.get(catalogParentKey(storeId, marker));
  if (!parent) throw new Error('Catalog isolation product fixture was not created.');
  const variant = await client.variant.create({
    data: {
      storeId,
      productId: parent.productId,
      title: 'Default',
      sku: `fixture-${keyHash(marker).slice(0, 20)}`,
      priceAmount: 100,
    },
    select: { id: true },
  });
  catalogParents.set(catalogParentKey(storeId, marker), { ...parent, variantId: variant.id });
}

async function prepareCatalogOption(client: TenantDbClient, storeId: string, marker: string) {
  await prepareCatalogProduct(client, storeId, marker);
  const parent = catalogParents.get(catalogParentKey(storeId, marker));
  if (!parent) throw new Error('Catalog isolation product fixture was not created.');
  const option = await client.productOption.create({
    data: {
      storeId,
      productId: parent.productId,
      name: `opt-${keyHash(marker).slice(0, 20)}`,
      position: 0,
    },
    select: { id: true },
  });
  catalogParents.set(catalogParentKey(storeId, marker), { ...parent, optionId: option.id });
}

async function prepareCatalogOptionValue(client: TenantDbClient, storeId: string, marker: string) {
  await prepareCatalogOption(client, storeId, marker);
  const parent = catalogParents.get(catalogParentKey(storeId, marker));
  if (!parent?.optionId) throw new Error('Catalog isolation option fixture was not created.');
  const value = await client.productOptionValue.create({
    data: {
      storeId,
      productId: parent.productId,
      optionId: parent.optionId,
      value: `val-${keyHash(marker).slice(0, 20)}`,
    },
    select: { id: true },
  });
  catalogParents.set(catalogParentKey(storeId, marker), { ...parent, valueId: value.id });
}

async function cleanupCatalogParents(client: TenantDbClient, storeId: string): Promise<void> {
  const products = await client.product.findMany({
    where: { storeId, title: { startsWith: 'isolation-fixture:' } },
    select: { id: true },
  });
  const productIds = products.map(({ id }) => id);
  if (productIds.length === 0) return;
  await client.productImage.deleteMany({ where: { storeId, productId: { in: productIds } } });
  const variants = await client.variant.findMany({
    where: { storeId, productId: { in: productIds } },
    select: { id: true },
  });
  const variantIds = variants.map(({ id }) => id);
  if (variantIds.length > 0) {
    await client.inventoryLevel.deleteMany({ where: { storeId, variantId: { in: variantIds } } });
    await client.variantOptionValue.deleteMany({
      where: { storeId, variantId: { in: variantIds } },
    });
    await client.variant.deleteMany({ where: { storeId, id: { in: variantIds } } });
  }
  await client.variantOptionValue.deleteMany({ where: { storeId, productId: { in: productIds } } });
  await client.productOptionValue.deleteMany({ where: { storeId, productId: { in: productIds } } });
  await client.productOption.deleteMany({ where: { storeId, productId: { in: productIds } } });
  await client.productSlug.deleteMany({ where: { storeId, productId: { in: productIds } } });
  await client.product.deleteMany({ where: { storeId, id: { in: productIds } } });
}

function cartData(marker: string) {
  return { tokenHash: keyHash(marker), currency: 'NPR', expiresAt: new Date(Date.now() + 3600000) };
}

// Reconstruct the same parent IDs in the harness's separate prepare and create calls.
function parentId(marker: string, kind: 'cart' | 'order') {
  const hash = keyHash(kind + marker);
  return [
    hash.slice(0, 8),
    hash.slice(8, 12),
    hash.slice(12, 16),
    hash.slice(16, 20),
    hash.slice(20, 32),
  ].join('-');
}

async function prepareCart(client: TenantDbClient, storeId: string, marker: string) {
  await client.cart.create({
    data: { storeId, id: parentId(marker, 'cart'), ...cartData(marker) },
  });
}

function orderData(marker: string) {
  return {
    cartId: parentId(marker, 'cart'),
    orderNumber: parseInt(keyHash(marker).slice(0, 7), 16) + 1001,
    contactName: marker,
    contactEmail: 'fixture@example.test',
    contactPhone: '1234567890',
    shippingAddressLine1: 'Test street',
    shippingCity: 'Kathmandu',
    shippingCountryCode: 'NP',
    currency: 'NPR',
    subtotalAmount: 100,
    shippingAmount: 0,
    totalAmount: 100,
  };
}

async function prepareOrder(client: TenantDbClient, storeId: string, marker: string) {
  await prepareCart(client, storeId, marker);
  await client.order.create({
    data: { storeId, id: parentId(marker, 'order'), ...orderData(marker) },
  });
}

export const fixtures: Partial<Record<StoreModelName, StoreOwnedFixture>> = {
  CustomerSession: {
    freshMarker,
    create: async (client, storeId, marker) => {
      const customer = await client.customer.create({
        data: {
          storeId,
          email: `${createHash('sha256').update(marker).digest('hex').slice(0, 12)}@example.test`,
          passwordHash: 'test-only-unusable-hash',
          name: marker,
        } satisfies CustomerUncheckedCreateInput,
        select: { id: true },
      });
      const tokenHash = createHash('sha256').update(marker).digest('hex');
      try {
        const row = await client.customerSession.create({
          data: {
            storeId,
            customerId: customer.id,
            familyId: randomUUID(),
            tokenHash,
            expiresAt: new Date(Date.now() + 60_000),
          } satisfies CustomerSessionUncheckedCreateInput,
          select: { id: true },
        });
        return { id: row.id, expectedMarker: tokenHash };
      } catch (error) {
        await client.customer.deleteMany({ where: { id: customer.id } });
        throw error;
      }
    },
    run: async (client, operation, requestData) => {
      const where = requestData.id ? { id: requestData.id } : { storeId: requestData.storeId };
      const tokenHash = createHash('sha256').update(requestData.marker).digest('hex');
      switch (operation) {
        case 'findMany':
          return client.customerSession.findMany({ where, select: { id: true, storeId: true } });
        case 'findFirst':
          return client.customerSession.findFirst({ where, select: { id: true, storeId: true } });
        case 'findUnique':
          return client.customerSession.findUnique({
            where: { id: requestData.id ?? '' },
            select: { id: true, storeId: true, tokenHash: true },
          });
        case 'count':
          return client.customerSession.count({ where });
        case 'aggregate':
          return client.customerSession.aggregate({ where, _count: { _all: true } });
        case 'groupBy':
          return client.customerSession.groupBy({ where, by: ['storeId'], _count: { _all: true } });
        case 'update':
          return client.customerSession.update({
            where: { id: requestData.id ?? '' },
            data: { usedAt: new Date() },
          });
        case 'updateMany':
          return client.customerSession.updateMany({ where, data: { usedAt: new Date() } });
        case 'delete':
          return client.customerSession.delete({ where: { id: requestData.id ?? '' } });
        case 'deleteMany':
          return client.customerSession.deleteMany({ where });
        case 'upsert': {
          const customer = await client.customer.findFirst({
            where: { storeId: requestData.otherStoreId ?? '' },
            select: { id: true },
          });
          if (!customer) throw new Error('Expected a same-store customer for the upsert fixture.');
          return client.customerSession.upsert({
            where: { id: requestData.id ?? '' },
            create: {
              storeId: requestData.otherStoreId ?? '',
              customerId: customer.id,
              familyId: randomUUID(),
              tokenHash,
              expiresAt: new Date(Date.now() + 60_000),
            } satisfies CustomerSessionUncheckedCreateInput,
            update: { usedAt: new Date() },
          });
        }
        case 'createMismatch':
          return client.customerSession.create({
            data: {
              storeId: requestData.otherStoreId ?? '',
              customerId: randomUUID(),
              familyId: randomUUID(),
              tokenHash,
              expiresAt: new Date(Date.now() + 60_000),
            } satisfies CustomerSessionUncheckedCreateInput,
          });
        case 'createManyMixed':
          return client.customerSession.createMany({
            data: [
              {
                storeId: requestData.storeId,
                customerId: requestData.id ?? '',
                familyId: randomUUID(),
                tokenHash,
                expiresAt: new Date(Date.now() + 60_000),
              },
              {
                storeId: requestData.otherStoreId ?? '',
                customerId: requestData.id ?? '',
                familyId: randomUUID(),
                tokenHash: `${tokenHash.slice(0, 63)}a`,
                expiresAt: new Date(Date.now() + 60_000),
              },
            ],
          });
        case 'move':
          return client.customerSession.update({
            where: { id: requestData.id ?? '' },
            data: { storeId: requestData.otherStoreId ?? '' },
          });
        case 'relation':
          return client.customerSession.create({
            data: {
              store: { connect: { id: requestData.storeId } },
              customer: {
                connect: { storeId_id: { storeId: requestData.storeId, id: requestData.id ?? '' } },
              },
              familyId: randomUUID(),
              tokenHash,
              expiresAt: new Date(Date.now() + 60_000),
            },
          });
        case 'nested':
          return client.customerSession.create({
            data: {
              storeId: requestData.storeId,
              customerId: requestData.id ?? '',
              familyId: randomUUID(),
              tokenHash,
              expiresAt: new Date(Date.now() + 60_000),
              nested: { connect: { id: requestData.id ?? '' } },
            } as never,
          });
        default:
          throw new Error(`Unknown CustomerSession test operation: ${operation}`);
      }
    },
    cleanup: async (client, storeId) => {
      await client.customerSession.deleteMany({ where: { storeId } });
      await client.customer.deleteMany({ where: { storeId } });
    },
    inspectUnscoped: async (client, id) =>
      client.customerSession.findUnique({ where: { id }, select: { storeId: true } }),
    cleanupUnscoped: async (client, id) => {
      await client.customerSession.deleteMany({ where: { id } });
    },
    listUnscoped: async (client, storeId) =>
      client.customerSession.findMany({ where: { storeId }, select: { id: true, storeId: true } }),
    marker: async (client, id) =>
      (await client.customerSession.findUnique({ where: { id }, select: { tokenHash: true } }))
        ?.tokenHash ?? null,
  },
  Customer: {
    freshMarker,
    create: async (client, storeId, marker) => {
      const row = await client.customer.create({
        data: {
          storeId,
          email: `${createHash('sha256').update(marker).digest('hex').slice(0, 12)}@example.test`,
          passwordHash: 'test-only-unusable-hash',
          name: marker,
        } satisfies CustomerUncheckedCreateInput,
        select: { id: true },
      });
      return { id: row.id, expectedMarker: marker };
    },
    run: async (client, operation, requestData) => {
      const where = requestData.id ? { id: requestData.id } : { storeId: requestData.storeId };
      const email = `${createHash('sha256').update(requestData.marker).digest('hex').slice(0, 12)}@example.test`;
      switch (operation) {
        case 'findMany':
          return client.customer.findMany({ where, select: { id: true, storeId: true } });
        case 'findFirst':
          return client.customer.findFirst({ where, select: { id: true, storeId: true } });
        case 'findUnique':
          return client.customer.findUnique({
            where: { id: requestData.id ?? '' },
            select: { id: true, storeId: true, name: true },
          });
        case 'count':
          return client.customer.count({ where });
        case 'aggregate':
          return client.customer.aggregate({ where, _count: { _all: true } });
        case 'groupBy':
          return client.customer.groupBy({ where, by: ['storeId'], _count: { _all: true } });
        case 'update':
          return client.customer.update({
            where: { id: requestData.id ?? '' },
            data: { name: requestData.marker },
          });
        case 'updateMany':
          return client.customer.updateMany({ where, data: { name: requestData.marker } });
        case 'delete':
          return client.customer.delete({ where: { id: requestData.id ?? '' } });
        case 'deleteMany':
          return client.customer.deleteMany({ where });
        case 'upsert':
          return client.customer.upsert({
            where: { id: requestData.id ?? '' },
            create: {
              storeId: requestData.otherStoreId ?? '',
              email,
              passwordHash: 'test-only-unusable-hash',
              name: requestData.marker,
            },
            update: { name: requestData.marker },
          });
        case 'createMismatch':
          return client.customer.create({
            data: {
              storeId: requestData.otherStoreId ?? '',
              email,
              passwordHash: 'test-only-unusable-hash',
              name: requestData.marker,
            },
          });
        case 'createManyMixed':
          return client.customer.createMany({
            data: [
              {
                storeId: requestData.storeId,
                email,
                passwordHash: 'test-only-unusable-hash',
                name: requestData.marker,
              },
              {
                storeId: requestData.otherStoreId ?? '',
                email: `${email.slice(0, -12)}other@example.test`,
                passwordHash: 'test-only-unusable-hash',
                name: requestData.marker,
              },
            ],
          });
        case 'move':
          return client.customer.update({
            where: { id: requestData.id ?? '' },
            data: { storeId: requestData.otherStoreId ?? '' },
          });
        case 'relation':
          return client.customer.create({
            data: {
              store: { connect: { id: requestData.storeId } },
              email,
              passwordHash: 'test-only-unusable-hash',
              name: requestData.marker,
            },
          });
        case 'nested':
          return client.customer.create({
            data: {
              storeId: requestData.storeId,
              email,
              passwordHash: 'test-only-unusable-hash',
              name: requestData.marker,
              sessions: { create: [] },
            },
          });
        default:
          throw new Error(`Unknown Customer test operation: ${operation}`);
      }
    },
    cleanup: async (client, storeId) => {
      await client.customerSession.deleteMany({ where: { storeId } });
      await client.customer.deleteMany({ where: { storeId } });
    },
    inspectUnscoped: async (client, id) =>
      client.customer.findUnique({ where: { id }, select: { storeId: true } }),
    cleanupUnscoped: async (client, id) => {
      await client.customer.deleteMany({ where: { id } });
    },
    listUnscoped: async (client, storeId) =>
      client.customer.findMany({ where: { storeId }, select: { id: true, storeId: true } }),
    marker: async (client, id) =>
      (await client.customer.findUnique({ where: { id }, select: { name: true } }))?.name ?? null,
  },
  StoreSettings: {
    freshMarker,
    create: async (client, storeId, marker) => {
      const row = await client.storeSettings.update({
        where: { storeId },
        data: { contactEmail: `${marker.toLowerCase()}@example.test` },
        select: { id: true },
      });
      return { id: row.id, expectedMarker: `${marker.toLowerCase()}@example.test` };
    },
    run: async (client, operation, requestData) => {
      const where = requestData.id
        ? { id: requestData.id }
        : requestData.useStoreFilter === false
          ? {}
          : { storeId: requestData.storeId };
      switch (operation) {
        case 'findMany':
          return client.storeSettings.findMany({ where, select: { id: true, storeId: true } });
        case 'findFirst':
          return client.storeSettings.findFirst({ where, select: { id: true, storeId: true } });
        case 'findUnique':
          return client.storeSettings.findUnique({
            where: { id: requestData.id ?? '' },
            select: { id: true, storeId: true, contactEmail: true },
          });
        case 'count':
          return client.storeSettings.count({ where });
        case 'aggregate':
          return client.storeSettings.aggregate({ where, _count: { _all: true } });
        case 'groupBy':
          return client.storeSettings.groupBy({ where, by: ['storeId'], _count: { _all: true } });
        case 'update':
          return client.storeSettings.update({
            where: { id: requestData.id ?? '' },
            data: { contactEmail: `${requestData.marker.toLowerCase()}@example.test` },
          });
        case 'updateMany':
          return client.storeSettings.updateMany({
            where,
            data: { contactEmail: `${requestData.marker.toLowerCase()}@example.test` },
          });
        case 'delete':
          return client.storeSettings.delete({ where: { id: requestData.id ?? '' } });
        case 'deleteMany':
          return client.storeSettings.deleteMany({ where });
        case 'upsert':
          return client.storeSettings.upsert({
            where: { id: requestData.id ?? '' },
            create: {
              storeId: requestData.otherStoreId ?? '',
              contactEmail: `${requestData.marker.toLowerCase()}@example.test`,
            },
            update: { contactEmail: `${requestData.marker.toLowerCase()}@example.test` },
            select: { id: true, storeId: true, contactEmail: true },
          });
        case 'createMismatch':
          return client.storeSettings.create({
            data: {
              storeId: requestData.otherStoreId ?? '',
              contactEmail: `${requestData.marker.toLowerCase()}@example.test`,
            },
          });
        case 'createManyMixed':
          return client.storeSettings.createMany({
            data: [
              {
                storeId: requestData.storeId,
                contactEmail: `${requestData.marker.toLowerCase()}-a@example.test`,
              },
              {
                storeId: requestData.otherStoreId ?? '',
                contactEmail: `${requestData.marker.toLowerCase()}-b@example.test`,
              },
            ],
          });
        case 'move':
          return client.storeSettings.update({
            where: { id: requestData.id ?? '' },
            data: { storeId: requestData.otherStoreId ?? '' },
          });
        case 'relation':
          return client.storeSettings.create({
            data: {
              store: { connect: { id: requestData.storeId } },
              contactEmail: `${requestData.marker.toLowerCase()}@example.test`,
            },
          });
        case 'nested': {
          const data = {
            storeId: requestData.storeId,
            contactEmail: `${requestData.marker.toLowerCase()}@example.test`,
            nested: { connect: { id: requestData.id ?? '' } },
          } as unknown as StoreSettingsCreateInput;
          return client.storeSettings.create({ data });
        }
        default:
          throw new Error(`Unknown StoreSettings test operation: ${operation}`);
      }
    },
    cleanup: async (client, storeId) => {
      await client.storeSettings.deleteMany({ where: { storeId } });
    },
    inspectUnscoped: async (client, id) =>
      client.storeSettings.findUnique({ where: { id }, select: { storeId: true } }),
    cleanupUnscoped: async (client, id) => {
      await client.storeSettings.deleteMany({ where: { id } });
    },
    listUnscoped: async (client, storeId) =>
      client.storeSettings.findMany({ where: { storeId }, select: { id: true, storeId: true } }),
    marker: async (client, id) =>
      (await client.storeSettings.findUnique({ where: { id }, select: { contactEmail: true } }))
        ?.contactEmail ?? null,
  },
  StoreDomain: {
    freshMarker,
    create: async (client, storeId, _marker) => {
      const host = uniqueHost();
      const row = await client.storeDomain.create({
        data: { storeId, host, isPrimary: false } satisfies StoreDomainUncheckedCreateInput,
        select: { id: true },
      });
      return { id: row.id, expectedMarker: host };
    },
    run: async (client, operation, requestData) => {
      const where = requestData.id
        ? { id: requestData.id }
        : requestData.useStoreFilter === false
          ? {}
          : { storeId: requestData.storeId };
      switch (operation) {
        case 'findMany':
          return client.storeDomain.findMany({ where, select: { id: true, storeId: true } });
        case 'findFirst':
          return client.storeDomain.findFirst({ where, select: { id: true, storeId: true } });
        case 'findUnique':
          return client.storeDomain.findUnique({
            where: { id: requestData.id ?? '' },
            select: { id: true, storeId: true, host: true },
          });
        case 'count':
          return client.storeDomain.count({ where });
        case 'aggregate':
          return client.storeDomain.aggregate({ where, _count: { _all: true } });
        case 'groupBy':
          return client.storeDomain.groupBy({ where, by: ['storeId'], _count: { _all: true } });
        case 'update':
          return client.storeDomain.update({
            where: { id: requestData.id ?? '' },
            data: { host: uniqueHost() },
          });
        case 'updateMany':
          return client.storeDomain.updateMany({
            where,
            data: { host: uniqueHost() },
          });
        case 'delete':
          return client.storeDomain.delete({ where: { id: requestData.id ?? '' } });
        case 'deleteMany':
          return client.storeDomain.deleteMany({ where });
        case 'upsert':
          return client.storeDomain.upsert({
            where: { id: requestData.id ?? '' },
            create: {
              storeId: requestData.otherStoreId ?? '',
              host: uniqueHost(),
            },
            update: { host: uniqueHost() },
            select: { id: true, storeId: true, host: true },
          });
        case 'createMismatch':
          return client.storeDomain.create({
            data: {
              storeId: requestData.otherStoreId ?? '',
              host: uniqueHost(),
            },
          });
        case 'createManyMixed':
          return client.storeDomain.createMany({
            data: [
              { storeId: requestData.storeId, host: uniqueHost() },
              {
                storeId: requestData.otherStoreId ?? '',
                host: uniqueHost(),
              },
            ],
          });
        case 'move':
          return client.storeDomain.update({
            where: { id: requestData.id ?? '' },
            data: { storeId: requestData.otherStoreId ?? '' },
          });
        case 'relation':
          return client.storeDomain.create({
            data: {
              store: { connect: { id: requestData.storeId } },
              host: uniqueHost(),
            },
          });
        case 'nested': {
          const data = {
            storeId: requestData.storeId,
            host: uniqueHost(),
            nested: { connect: { id: requestData.id ?? '' } },
          } as unknown as StoreDomainCreateInput;
          return client.storeDomain.create({ data });
        }
        default:
          throw new Error(`Unknown StoreDomain test operation: ${operation}`);
      }
    },
    cleanup: async (client, storeId) => {
      await client.storeDomain.deleteMany({ where: { storeId } });
    },
    inspectUnscoped: async (client, id) =>
      client.storeDomain.findUnique({ where: { id }, select: { storeId: true } }),
    cleanupUnscoped: async (client, id) => {
      await client.storeDomain.deleteMany({ where: { id } });
    },
    listUnscoped: async (client, storeId) =>
      client.storeDomain.findMany({ where: { storeId }, select: { id: true, storeId: true } }),
    marker: async (client, id) =>
      (await client.storeDomain.findUnique({ where: { id }, select: { host: true } }))?.host ??
      null,
  },
  StoreApiKey: {
    freshMarker,
    create: async (client, storeId, marker) => {
      const row = await client.storeApiKey.create({
        data: {
          storeId,
          ...apiKeyData(marker),
        } satisfies StoreApiKeyUncheckedCreateInput,
        select: { id: true },
      });
      return { id: row.id, expectedMarker: marker };
    },
    run: async (client, operation, requestData) => {
      const where = requestData.id
        ? { id: requestData.id }
        : requestData.useStoreFilter === false
          ? {}
          : { storeId: requestData.storeId };
      switch (operation) {
        case 'findMany':
          return client.storeApiKey.findMany({ where, select: { id: true, storeId: true } });
        case 'findFirst':
          return client.storeApiKey.findFirst({ where, select: { id: true, storeId: true } });
        case 'findUnique':
          return client.storeApiKey.findUnique({
            where: { id: requestData.id ?? '' },
            select: { id: true, storeId: true, name: true },
          });
        case 'count':
          return client.storeApiKey.count({ where });
        case 'aggregate':
          return client.storeApiKey.aggregate({ where, _count: { _all: true } });
        case 'groupBy':
          return client.storeApiKey.groupBy({ where, by: ['storeId'], _count: { _all: true } });
        case 'update':
          return client.storeApiKey.update({
            where: { id: requestData.id ?? '' },
            data: { name: requestData.marker },
          });
        case 'updateMany':
          return client.storeApiKey.updateMany({ where, data: { name: requestData.marker } });
        case 'delete':
          return client.storeApiKey.delete({ where: { id: requestData.id ?? '' } });
        case 'deleteMany':
          return client.storeApiKey.deleteMany({ where });
        case 'upsert':
          return client.storeApiKey.upsert({
            where: { id: requestData.id ?? '' },
            create: {
              ...apiKeyData(`${requestData.marker}-upsert`),
              storeId: requestData.otherStoreId ?? '',
            },
            update: { name: requestData.marker },
            select: { id: true, storeId: true, name: true },
          });
        case 'createMismatch':
          return client.storeApiKey.create({
            data: {
              ...apiKeyData(`${requestData.marker}-mismatch`),
              storeId: requestData.otherStoreId ?? '',
            },
          });
        case 'createManyMixed':
          return client.storeApiKey.createMany({
            data: [
              {
                ...apiKeyData(`${requestData.marker}-mixed-a`),
                storeId: requestData.storeId,
              },
              {
                ...apiKeyData(`${requestData.marker}-mixed-b`),
                storeId: requestData.otherStoreId ?? '',
              },
            ],
          });
        case 'move':
          return client.storeApiKey.update({
            where: { id: requestData.id ?? '' },
            data: { storeId: requestData.otherStoreId ?? '' },
          });
        case 'relation':
          return client.storeApiKey.create({
            data: {
              ...apiKeyData(`${requestData.marker}-relation`),
              store: { connect: { id: requestData.storeId } },
            },
          });
        case 'nested': {
          const data = {
            ...apiKeyData(`${requestData.marker}-nested`),
            storeId: requestData.storeId,
            nested: { connect: { id: requestData.id ?? '' } },
          } as unknown as StoreApiKeyCreateInput;
          return client.storeApiKey.create({ data });
        }
        default:
          throw new Error(`Unknown StoreApiKey test operation: ${operation}`);
      }
    },
    cleanup: async (client, storeId) => {
      await client.storeApiKey.deleteMany({ where: { storeId } });
    },
    inspectUnscoped: async (client, id) =>
      client.storeApiKey.findUnique({ where: { id }, select: { storeId: true } }),
    cleanupUnscoped: async (client, id) => {
      await client.storeApiKey.deleteMany({ where: { id } });
    },
    listUnscoped: async (client, storeId) =>
      client.storeApiKey.findMany({ where: { storeId }, select: { id: true, storeId: true } }),
    marker: async (client, id) =>
      (await client.storeApiKey.findUnique({ where: { id }, select: { name: true } }))?.name ??
      null,
  },
  Cart: tenantFixture(
    'cart',
    'tokenHash',
    (_, marker) => cartData(marker),
    (marker) => ({ tokenHash: keyHash(marker) }),
  ),
  CartItem: tenantFixture(
    'cartItem',
    'quantity',
    (storeId, marker) => ({
      cartId: parentId(marker, 'cart'),
      variantId: catalogParents.get(catalogParentKey(storeId, marker))?.variantId,
      quantity: 1,
    }),
    () => ({ quantity: 2 }),
    async (client, storeId, marker) => {
      await prepareCart(client, storeId, marker);
      await prepareCatalogVariant(client, storeId, marker);
    },
    cleanupCatalogParents,
  ),
  Order: tenantFixture(
    'order',
    'contactName',
    (_, marker) => orderData(marker),
    (marker) => ({ contactName: marker }),
    prepareCart,
  ),
  OrderItem: tenantFixture(
    'orderItem',
    'sku',
    (_, marker) => ({
      orderId: parentId(marker, 'order'),
      productTitle: 'Product',
      variantTitle: 'Default',
      sku: marker,
      unitPriceAmount: 100,
      quantity: 1,
      lineTotalAmount: 100,
    }),
    (marker) => ({ sku: marker }),
    prepareOrder,
  ),
  OrderEvent: tenantFixture(
    'orderEvent',
    'note',
    (_, marker) => ({
      orderId: parentId(marker, 'order'),
      type: 'PLACED',
      actorType: 'SYSTEM',
      toFulfilmentStatus: 'PENDING',
      note: marker,
    }),
    (marker) => ({ note: marker }),
    prepareOrder,
  ),
  OrderCounter: tenantFixture(
    'orderCounter',
    'lastNumber',
    () => ({ lastNumber: 1000 }),
    () => ({ lastNumber: 1001 }),
  ),
  CheckoutIdempotency: tenantFixture(
    'checkoutIdempotency',
    'keyHash',
    (_, marker) => ({
      cartId: parentId(marker, 'cart'),
      keyHash: keyHash(marker),
      requestHash: keyHash('request' + marker),
    }),
    (marker) => ({ keyHash: keyHash(marker) }),
    prepareCart,
  ),
  Category: tenantFixture(
    'category',
    'slug',
    (_storeId, marker) => ({
      name: marker,
      slug: `fixture-${keyHash(marker).slice(0, 20)}`,
    }),
    (marker) => ({ name: marker }),
  ),
  Product: tenantFixture(
    'product',
    'slug',
    (_storeId, marker) => ({
      title: marker,
      slug: `fixture-${keyHash(marker).slice(0, 20)}`,
    }),
    (marker) => ({ title: marker }),
  ),
  ProductSlug: tenantFixture(
    'productSlug',
    'slug',
    (storeId, marker) => ({
      productId: catalogParents.get(catalogParentKey(storeId, marker))?.productId,
      slug: `slug-${keyHash(marker).slice(0, 12)}`,
    }),
    (marker) => ({ slug: `slug-${keyHash(marker).slice(0, 12)}` }),
    prepareCatalogProduct,
    cleanupCatalogParents,
  ),
  ProductImage: tenantFixture(
    'productImage',
    'url',
    (storeId, marker) => ({
      productId: catalogParents.get(catalogParentKey(storeId, marker))?.productId,
      url: `https://isolation-fixtures.example.test/${keyHash(marker)}`,
    }),
    () => ({ altText: 'updated isolation marker' }),
    prepareCatalogProduct,
    cleanupCatalogParents,
  ),
  Variant: tenantFixture(
    'variant',
    'sku',
    (storeId, marker) => ({
      productId: catalogParents.get(catalogParentKey(storeId, marker))?.productId,
      title: marker,
      sku: `fixture-${keyHash(marker).slice(0, 20)}`,
      priceAmount: 100,
    }),
    (marker) => ({ title: marker }),
    prepareCatalogProduct,
    cleanupCatalogParents,
  ),
  InventoryLevel: tenantFixture(
    'inventoryLevel',
    'variantId',
    (storeId, marker) => ({
      variantId: catalogParents.get(catalogParentKey(storeId, marker))?.variantId,
    }),
    () => ({ allowBackorder: true }),
    prepareCatalogVariant,
    cleanupCatalogParents,
  ),
  ProductOption: tenantFixture(
    'productOption',
    'name',
    (storeId, marker) => ({
      productId: catalogParents.get(catalogParentKey(storeId, marker))?.productId,
      name: marker,
    }),
    (marker) => ({ name: marker }),
    prepareCatalogOption,
    cleanupCatalogParents,
  ),
  ProductOptionValue: tenantFixture(
    'productOptionValue',
    'value',
    (storeId, marker) => {
      const parent = catalogParents.get(catalogParentKey(storeId, marker));
      return { productId: parent?.productId, optionId: parent?.optionId, value: marker };
    },
    (marker) => ({ value: marker }),
    prepareCatalogOptionValue,
    cleanupCatalogParents,
  ),
  VariantOptionValue: {
    freshMarker,
    create: async (client, storeId, marker) => {
      await prepareCatalogOptionValue(client, storeId, marker);
      const parent = catalogParents.get(catalogParentKey(storeId, marker));
      if (!parent?.productId || !parent.optionId || !parent.valueId)
        throw new Error('Catalog option link fixture chain was not created.');
      const variant = await client.variant.create({
        data: {
          storeId,
          productId: parent.productId,
          title: 'Default',
          sku: `fixture-${keyHash(`${marker}-variant`).slice(0, 20)}`,
          priceAmount: 100,
        },
        select: { id: true },
      });
      catalogParents.set(catalogParentKey(storeId, marker), { ...parent, variantId: variant.id });
      await client.variantOptionValue.create({
        data: {
          storeId,
          productId: parent.productId,
          variantId: variant.id,
          optionId: parent.optionId,
          optionValueId: parent.valueId,
        },
      });
      return {
        id: `${storeId}:${variant.id}:${parent.optionId}`,
        expectedMarker: parent.valueId,
      };
    },
    run: async (client, operation, request) => {
      const [, variantId, optionId] = (request.id ?? '').split(':');
      const identityWhere = variantId && optionId ? { variantId, optionId } : undefined;
      const requireIdentity = () => {
        if (!identityWhere || !variantId || !optionId)
          throw new Error('Composite fixture identity is invalid.');
        return { identityWhere, variantId, optionId };
      };
      const rows = async () => {
        const values = await client.variantOptionValue.findMany({
          where: identityWhere ?? { storeId: request.storeId },
          select: { storeId: true, variantId: true, optionId: true },
        });
        return values.map((value) => ({
          id: `${value.storeId}:${value.variantId}:${value.optionId}`,
          storeId: value.storeId,
        }));
      };
      switch (operation) {
        case 'findMany':
          return rows();
        case 'findFirst': {
          const result = (await rows())[0];
          return result ?? null;
        }
        case 'findUnique': {
          const { identityWhere: target } = requireIdentity();
          const result = await client.variantOptionValue.findFirst({
            where: target,
            select: { storeId: true, variantId: true, optionId: true },
          });
          return result
            ? {
                id: `${result.storeId}:${result.variantId}:${result.optionId}`,
                storeId: result.storeId,
              }
            : null;
        }
        case 'count':
          return client.variantOptionValue.count({
            where: identityWhere ?? { storeId: request.storeId },
          });
        case 'aggregate':
          return client.variantOptionValue.aggregate({
            where: identityWhere ?? { storeId: request.storeId },
            _count: { _all: true },
          });
        case 'groupBy':
          return client.variantOptionValue.groupBy({
            where: identityWhere ?? { storeId: request.storeId },
            by: ['storeId'],
            _count: { _all: true },
          });
        case 'update': {
          const { variantId: targetVariantId, optionId: targetOptionId } = requireIdentity();
          return client.variantOptionValue.update({
            where: {
              storeId_variantId_optionId: {
                storeId: request.storeId,
                variantId: targetVariantId,
                optionId: targetOptionId,
              },
            },
            data: {},
          });
        }
        case 'updateMany':
          return client.variantOptionValue.updateMany({
            where: identityWhere ?? { storeId: request.storeId },
            data: {},
          });
        case 'delete': {
          const { variantId: targetVariantId, optionId: targetOptionId } = requireIdentity();
          return client.variantOptionValue.delete({
            where: {
              storeId_variantId_optionId: {
                storeId: request.storeId,
                variantId: targetVariantId,
                optionId: targetOptionId,
              },
            },
          });
        }
        case 'deleteMany':
          return client.variantOptionValue.deleteMany({
            where: identityWhere ?? { storeId: request.storeId },
          });
        case 'upsert': {
          const upsertStoreId = request.otherStoreId ?? request.storeId;
          const upsertMarker = `${request.marker}-upsert`;
          await prepareCatalogOptionValue(client, upsertStoreId, upsertMarker);
          const parent = catalogParents.get(catalogParentKey(upsertStoreId, upsertMarker));
          if (!parent?.productId || !parent.optionId || !parent.valueId)
            throw new Error('Catalog option link upsert fixture chain was not created.');
          const variant = await client.variant.create({
            data: {
              storeId: upsertStoreId,
              productId: parent.productId,
              title: 'Upsert fixture variant',
              sku: `fixture-${keyHash(`${upsertMarker}-variant`).slice(0, 20)}`,
              priceAmount: 100,
            },
            select: { id: true },
          });
          const result = await client.variantOptionValue.upsert({
            where: {
              storeId_variantId_optionId: {
                storeId: upsertStoreId,
                variantId: variant.id,
                optionId: parent.optionId,
              },
            },
            create: {
              storeId: upsertStoreId,
              productId: parent.productId,
              variantId: variant.id,
              optionId: parent.optionId,
              optionValueId: parent.valueId,
            },
            update: {},
          });
          return {
            id: `${result.storeId}:${result.variantId}:${result.optionId}`,
            storeId: result.storeId,
          };
        }
        case 'createMismatch':
          return client.variantOptionValue.create({
            data: {
              storeId: request.otherStoreId ?? '',
              productId: request.id ?? '',
              variantId: variantId ?? '',
              optionId: optionId ?? '',
              optionValueId: request.id ?? '',
            },
          });
        case 'createManyMixed':
          return client.variantOptionValue.createMany({
            data: [
              {
                storeId: request.storeId,
                productId: request.id ?? '',
                variantId: variantId ?? '',
                optionId: optionId ?? '',
                optionValueId: request.id ?? '',
              },
              {
                storeId: request.otherStoreId ?? '',
                productId: request.id ?? '',
                variantId: variantId ?? '',
                optionId: optionId ?? '',
                optionValueId: request.id ?? '',
              },
            ],
          });
        case 'move':
          return client.variantOptionValue.update({
            where: {
              storeId_variantId_optionId: {
                storeId: request.storeId,
                variantId: variantId ?? '',
                optionId: optionId ?? '',
              },
            },
            data: { storeId: request.otherStoreId ?? '' },
          });
        case 'relation':
          return client.variantOptionValue.create({
            data: {
              store: { connect: { id: request.storeId } },
              productId: request.id ?? '',
              variantId: variantId ?? '',
              optionId: optionId ?? '',
              optionValueId: request.id ?? '',
            },
          } as never);
        case 'nested':
          return client.variantOptionValue.create({
            data: {
              storeId: request.storeId,
              productId: request.id ?? '',
              variantId,
              optionId,
              optionValueId: request.id ?? '',
              nested: { connect: { id: request.id } },
            } as never,
          });
        default:
          throw new Error(`Unknown VariantOptionValue test operation: ${operation}`);
      }
    },
    marker: async (client, id) => {
      const [, variantId, optionId] = id.split(':');
      if (!variantId || !optionId) return null;
      return (
        (
          await client.variantOptionValue.findFirst({
            where: { variantId, optionId },
            select: { optionValueId: true },
          })
        )?.optionValueId ?? null
      );
    },
    cleanup: async (client, storeId) => {
      await client.variantOptionValue.deleteMany({ where: { storeId } });
    },
    inspectUnscoped: async (client, id) => {
      const [, variantId, optionId] = id.split(':');
      if (!variantId || !optionId) return null;
      return client.variantOptionValue.findFirst({
        where: { variantId, optionId },
        select: { storeId: true },
      }) as Promise<{ storeId: string } | null>;
    },
    cleanupUnscoped: async (client, id) => {
      const [, variantId, optionId] = id.split(':');
      if (!variantId || !optionId) return;
      const row = await client.variantOptionValue.findFirst({
        where: { variantId, optionId },
        select: { storeId: true },
      });
      if (row) {
        await client.variantOptionValue.delete({
          where: {
            storeId_variantId_optionId: { storeId: row.storeId, variantId, optionId },
          },
        });
      }
    },
    listUnscoped: async (client, storeId) => {
      const rows = await client.variantOptionValue.findMany({
        where: { storeId },
        select: { storeId: true, variantId: true, optionId: true },
      });
      return rows.map((row) => ({
        id: `${row.storeId}:${row.variantId}:${row.optionId}`,
        storeId: row.storeId,
      }));
    },
  },
} satisfies Record<string, StoreOwnedFixture>;
