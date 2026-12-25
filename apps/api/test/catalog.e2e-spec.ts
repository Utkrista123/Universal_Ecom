import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { PasswordService } from '../src/common/auth/password.service.js';
import { PrismaService } from '../src/infra/database/prisma.service.js';
import { createTestApp, closeTestApp } from './support/create-test-app.js';
import {
  createAuthStoreFixture,
  cleanupAuthStores,
  STRONG_PASSWORD,
  type AuthStoreFixture,
} from './auth/auth-fixtures.js';

type ApiResponse = { status: number; body: unknown };
type ErrorBody = { error: { code: string; message: string; requestId: string } };
type StaffSession = { store: AuthStoreFixture; token: string; userId: string };

function bodyFor(response: ApiResponse): string {
  return JSON.stringify(response.body);
}

function expectStatus(response: ApiResponse, status: number): void {
  expect(response.status, `status=${response.status} body=${bodyFor(response)}`).toBe(status);
}

function expectError(
  response: ApiResponse,
  status: number,
  code: string,
): asserts response is ApiResponse & { body: ErrorBody } {
  expectStatus(response, status);
  expect(response.body, `status=${response.status} body=${bodyFor(response)}`).toMatchObject({
    error: { code, message: expect.any(String), requestId: expect.any(String) },
  });
}

describe('catalog safety net (test database)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let passwords: PasswordService;
  const stores: AuthStoreFixture[] = [];
  const users: string[] = [];
  let owner: StaffSession;

  async function makeStore(): Promise<AuthStoreFixture> {
    const store = await createAuthStoreFixture(prisma);
    stores.push(store);
    return store;
  }

  async function makeOwner(store: AuthStoreFixture): Promise<StaffSession> {
    const user = await prisma.user.create({
      data: {
        id: randomUUID(),
        email: `catalog-${randomUUID()}@example.test`,
        passwordHash: await passwords.hash(STRONG_PASSWORD),
        name: 'Catalog Owner',
        memberships: { create: { storeId: store.id, role: 'OWNER' } },
      },
      select: { id: true, email: true },
    });
    users.push(user.id);
    const login = await request(app.getHttpServer())
      .post('/v1/staff/auth/login')
      .send({ email: user.email, password: STRONG_PASSWORD });
    expectStatus(login, 200);
    return { store, token: (login.body as { accessToken: string }).accessToken, userId: user.id };
  }

  function staff(
    method: 'get' | 'post' | 'patch' | 'put' | 'delete',
    path: string,
    session = owner,
  ) {
    const client = request(app.getHttpServer());
    return client[method](path)
      .set('Authorization', `Bearer ${session.token}`)
      .set('X-Store-Key', session.store.key);
  }

  async function createProduct(session = owner, input: Record<string, unknown> = {}) {
    const response = await staff('post', '/v1/staff/catalog/products', session).send({
      title: `Catalog product ${randomUUID()}`,
      slug: `catalog-product-${randomUUID()}`,
      description: 'Plain product description',
      variant: {
        title: 'Default',
        sku: `SKU-${randomUUID()}`,
        priceAmount: 1000,
        quantityOnHand: 4,
        allowBackorder: true,
        lowStockThreshold: 1,
      },
      ...input,
    });
    expectStatus(response, 201);
    return response.body as { id: string; slug: string; variants: Array<{ id: string }> };
  }

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    passwords = app.get(PasswordService);
    owner = await makeOwner(await makeStore());
  });

  afterEach(async () => {
    await prisma.productImage.deleteMany({
      where: { storeId: { in: stores.map(({ id }) => id) } },
    });
    await prisma.inventoryLevel.deleteMany({
      where: { storeId: { in: stores.map(({ id }) => id) } },
    });
    await prisma.variantOptionValue.deleteMany({
      where: { storeId: { in: stores.map(({ id }) => id) } },
    });
    await prisma.productOptionValue.deleteMany({
      where: { storeId: { in: stores.map(({ id }) => id) } },
    });
    await prisma.productOption.deleteMany({
      where: { storeId: { in: stores.map(({ id }) => id) } },
    });
    await prisma.variant.deleteMany({ where: { storeId: { in: stores.map(({ id }) => id) } } });
    await prisma.productSlug.deleteMany({ where: { storeId: { in: stores.map(({ id }) => id) } } });
    await prisma.product.deleteMany({ where: { storeId: { in: stores.map(({ id }) => id) } } });
    await prisma.category.deleteMany({
      where: { storeId: { in: stores.map(({ id }) => id) }, parentId: { not: null } },
    });
    await prisma.category.deleteMany({ where: { storeId: { in: stores.map(({ id }) => id) } } });
  });

  afterAll(async () => {
    await prisma.staffSession.deleteMany({ where: { userId: { in: users } } });
    await prisma.membership.deleteMany({ where: { userId: { in: users } } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
    await cleanupAuthStores(prisma, stores);
    await closeTestApp(app);
  });

  it('creates, updates, gets and lists products newest first with a cursor', async () => {
    const first = await createProduct();
    const second = await createProduct();
    const updated = await staff('patch', `/v1/staff/catalog/products/${first.id}`).send({
      title: 'Updated catalog product',
      description: 'Updated description',
    });
    expectStatus(updated, 200);
    expect(updated.body).toMatchObject({ id: first.id, title: 'Updated catalog product' });

    const detail = await staff('get', `/v1/staff/catalog/products/${first.id}`);
    expectStatus(detail, 200);
    expect(detail.body).toMatchObject({ id: first.id, variants: [expect.any(Object)] });

    const page = await staff('get', '/v1/staff/catalog/products?limit=1');
    expectStatus(page, 200);
    expect(page.body).toMatchObject({ items: [{ id: second.id }], nextCursor: expect.any(String) });
    const next = await staff(
      'get',
      `/v1/staff/catalog/products?limit=1&cursor=${encodeURIComponent((page.body as { nextCursor: string }).nextCursor)}`,
    );
    expectStatus(next, 200);
    expect((next.body as { items: Array<{ id: string }> }).items.map(({ id }) => id)).toContain(
      first.id,
    );
  });

  it('maintains the lowest active variant price through concurrent writes', async () => {
    const product = await createProduct(owner, {
      variant: { title: 'Base', sku: `LOW-${randomUUID()}`, priceAmount: 1000 },
    });
    const added = await staff('post', `/v1/staff/catalog/products/${product.id}/variants`).send({
      title: 'Cheaper',
      sku: `LOW-${randomUUID()}`,
      priceAmount: 500,
    });
    expectStatus(added, 201);
    const baseVariantId = product.variants[0]!.id;
    const cheapVariantId = (added.body as { id: string }).id;
    const afterAdd = await staff('get', `/v1/staff/catalog/products/${product.id}`);
    expectStatus(afterAdd, 200);
    expect(afterAdd.body).toMatchObject({ lowestActiveVariantPrice: 500 });

    const priceUpdates = await Promise.all([
      staff('patch', `/v1/staff/catalog/variants/${baseVariantId}`).send({ priceAmount: 300 }),
      staff('patch', `/v1/staff/catalog/variants/${cheapVariantId}`).send({ priceAmount: 400 }),
    ]);
    expect(priceUpdates.map((response) => response.status).sort()).toEqual([200, 200]);
    const afterPrices = await staff('get', `/v1/staff/catalog/products/${product.id}`);
    expect(afterPrices.body).toMatchObject({ lowestActiveVariantPrice: 300 });

    const racing = await Promise.all([
      staff('patch', `/v1/staff/catalog/variants/${baseVariantId}`).send({ priceAmount: 200 }),
      staff('post', `/v1/staff/catalog/variants/${cheapVariantId}/deactivate`),
    ]);
    expect(racing.map((response) => response.status).sort()).toEqual([200, 201]);
    const finalDetail = await staff('get', `/v1/staff/catalog/products/${product.id}`);
    expect(finalDetail.body).toMatchObject({ lowestActiveVariantPrice: 200 });
  });

  it('validates, clears, returns and isolates product SEO fields', async () => {
    const product = await createProduct(owner, {
      seoTitle: 'A product SEO title',
      seoDescription: 'A product SEO description',
    });
    const detail = await staff('get', `/v1/staff/catalog/products/${product.id}`);
    expectStatus(detail, 200);
    expect(detail.body).toMatchObject({
      seoTitle: 'A product SEO title',
      seoDescription: 'A product SEO description',
    });

    const tooLongTitle = await staff('patch', `/v1/staff/catalog/products/${product.id}`).send({
      seoTitle: 'x'.repeat(71),
    });
    expectError(tooLongTitle, 400, 'VALIDATION_ERROR');
    const blankDescription = await staff('patch', `/v1/staff/catalog/products/${product.id}`).send({
      seoDescription: '   ',
    });
    expectError(blankDescription, 400, 'VALIDATION_ERROR');

    const cleared = await staff('patch', `/v1/staff/catalog/products/${product.id}`).send({
      seoTitle: null,
      seoDescription: null,
    });
    expectStatus(cleared, 200);
    expect(cleared.body).toMatchObject({ seoTitle: null, seoDescription: null });

    const otherOwner = await makeOwner(await makeStore());
    const otherRead = await staff('get', `/v1/staff/catalog/products/${product.id}`, otherOwner);
    expectError(otherRead, 404, 'NOT_FOUND');
  });

  it('manages product options and values with limits and conflict rules', async () => {
    const product = await createProduct();
    const created = await staff('post', `/v1/staff/catalog/products/${product.id}/options`).send({
      name: 'Color',
    });
    expectStatus(created, 201);
    const option = created.body as { id: string };
    const listed = await staff('get', `/v1/staff/catalog/products/${product.id}/options`);
    expectStatus(listed, 200);
    expect((listed.body as Array<{ id: string }>).some(({ id }) => id === option.id)).toBe(true);

    const value = await staff('post', `/v1/staff/catalog/options/${option.id}/values`).send({
      value: 'Red',
    });
    expectStatus(value, 201);
    const valueId = (value.body as { id: string }).id;
    expectStatus(
      await staff('patch', `/v1/staff/catalog/options/${option.id}`).send({ name: 'Shade' }),
      200,
    );
    expectStatus(
      await staff('patch', `/v1/staff/catalog/option-values/${valueId}`).send({ value: 'Crimson' }),
      200,
    );
    expectError(
      await staff('post', `/v1/staff/catalog/products/${product.id}/options`).send({
        name: 'Shade',
      }),
      409,
      'CONFLICT',
    );
    expectStatus(await staff('delete', `/v1/staff/catalog/option-values/${valueId}`), 204);
    expectStatus(await staff('delete', `/v1/staff/catalog/options/${option.id}`), 204);
  });

  it('allows only one concurrent create at the 50-value limit', async () => {
    const product = await createProduct();
    const optionResponse = await staff(
      'post',
      `/v1/staff/catalog/products/${product.id}/options`,
    ).send({ name: 'Size' });
    expectStatus(optionResponse, 201);
    const optionId = (optionResponse.body as { id: string }).id;
    for (let index = 0; index < 49; index += 1) {
      expectStatus(
        await staff('post', `/v1/staff/catalog/options/${optionId}/values`).send({
          value: `Value ${index}`,
        }),
        201,
      );
    }
    const responses = await Promise.all([
      staff('post', `/v1/staff/catalog/options/${optionId}/values`).send({ value: 'Race A' }),
      staff('post', `/v1/staff/catalog/options/${optionId}/values`).send({ value: 'Race B' }),
    ]);
    expect(responses.map(({ status }) => status).sort()).toEqual([201, 409]);
  });

  it('validates complete option selections, legacy conversion and duplicate combinations', async () => {
    const product = await createProduct();
    const optionIds: string[] = [];
    const valueIds: string[] = [];
    for (const [optionName, value] of [
      ['Color', 'Red'],
      ['Size', 'Large'],
      ['Material', 'Cotton'],
    ]) {
      const option = await staff('post', `/v1/staff/catalog/products/${product.id}/options`).send({
        name: optionName,
      });
      expectStatus(option, 201);
      const optionId = (option.body as { id: string }).id;
      optionIds.push(optionId);
      const createdValue = await staff('post', `/v1/staff/catalog/options/${optionId}/values`).send(
        { value },
      );
      expectStatus(createdValue, 201);
      valueIds.push((createdValue.body as { id: string }).id);
    }
    const createVariant = (productId: string, ids: string[], sku = `selection-${randomUUID()}`) =>
      staff('post', `/v1/staff/catalog/products/${productId}/variants`).send({
        title: 'Selected variant',
        sku,
        priceAmount: 1000,
        optionValueIds: ids,
      });
    expectStatus(await createVariant(product.id, valueIds), 201);
    expectError(await createVariant(product.id, valueIds.slice(0, 2)), 409, 'CONFLICT');
    expectError(
      await createVariant(product.id, [valueIds[0]!, valueIds[1]!, valueIds[2]!, randomUUID()]),
      400,
      'VALIDATION_ERROR',
    );
    expectError(
      await createVariant(product.id, [valueIds[0]!, valueIds[0]!, valueIds[2]!]),
      409,
      'CONFLICT',
    );

    const otherProduct = await createProduct();
    const otherOption = await staff(
      'post',
      `/v1/staff/catalog/products/${otherProduct.id}/options`,
    ).send({ name: 'Other' });
    const otherValue = await staff(
      'post',
      `/v1/staff/catalog/options/${(otherOption.body as { id: string }).id}/values`,
    ).send({ value: 'Other value' });
    expectError(
      await createVariant(product.id, [
        valueIds[0]!,
        valueIds[1]!,
        (otherValue.body as { id: string }).id,
      ]),
      409,
      'CONFLICT',
    );

    const legacy = await createProduct();
    const legacyOption = await staff(
      'post',
      `/v1/staff/catalog/products/${legacy.id}/options`,
    ).send({ name: 'Legacy option' });
    const legacyValue = await staff(
      'post',
      `/v1/staff/catalog/options/${(legacyOption.body as { id: string }).id}/values`,
    ).send({ value: 'Legacy value' });
    const legacyVariantId = legacy.variants[0]!.id;
    const converted = await staff('patch', `/v1/staff/catalog/variants/${legacyVariantId}`).send({
      optionValueIds: [(legacyValue.body as { id: string }).id],
    });
    expectStatus(converted, 200);
    expect((converted.body as { optionValueIds: string[] }).optionValueIds).toEqual([
      (legacyValue.body as { id: string }).id,
    ]);

    const raceProduct = await createProduct();
    const raceOption = await staff(
      'post',
      `/v1/staff/catalog/products/${raceProduct.id}/options`,
    ).send({ name: 'Race' });
    const raceValue = await staff(
      'post',
      `/v1/staff/catalog/options/${(raceOption.body as { id: string }).id}/values`,
    ).send({ value: 'Race value' });
    const raceValueId = (raceValue.body as { id: string }).id;
    const raceResponses = await Promise.all([
      createVariant(raceProduct.id, [raceValueId], `race-${randomUUID()}`),
      createVariant(raceProduct.id, [raceValueId], `race-${randomUUID()}`),
    ]);
    expect(raceResponses.map(({ status }) => status).sort()).toEqual([201, 409]);
    expect(
      await prisma.variant.count({ where: { storeId: owner.store.id, productId: raceProduct.id } }),
    ).toBe(2);
  });

  it('returns storefront options and option value IDs without tenant or stock fields', async () => {
    const product = await createProduct();
    const optionResponse = await staff(
      'post',
      `/v1/staff/catalog/products/${product.id}/options`,
    ).send({ name: 'Color' });
    const optionId = (optionResponse.body as { id: string }).id;
    const valueResponse = await staff('post', `/v1/staff/catalog/options/${optionId}/values`).send({
      value: 'Red',
    });
    const valueId = (valueResponse.body as { id: string }).id;
    await staff('post', `/v1/staff/catalog/products/${product.id}/variants`).send({
      title: 'Red variant',
      sku: `storefront-${randomUUID()}`,
      priceAmount: 1100,
      optionValueIds: [valueId],
    });
    expectStatus(await staff('post', `/v1/staff/catalog/products/${product.id}/publish`), 201);
    const response = await request(app.getHttpServer())
      .get(`/v1/storefront/products/${product.slug}`)
      .set('X-Store-Key', owner.store.key);
    expectStatus(response, 200);
    expect(response.body).toMatchObject({
      options: [{ id: optionId, values: [{ id: valueId, value: 'Red' }] }],
    });
    expect(JSON.stringify(response.body)).not.toContain('storeId');
    expect(JSON.stringify(response.body)).not.toContain('quantityOnHand');
    expect((response.body as { variants: Array<{ optionValueIds: string[] }> }).variants).toEqual(
      expect.arrayContaining([expect.objectContaining({ optionValueIds: [valueId] })]),
    );
  });

  it('enforces product lifecycle transitions', async () => {
    const product = await createProduct();
    for (const action of ['publish', 'unpublish', 'archive', 'unarchive'] as const) {
      const response = await staff('post', `/v1/staff/catalog/products/${product.id}/${action}`);
      expectStatus(response, 201);
    }
    const detail = await staff('get', `/v1/staff/catalog/products/${product.id}`);
    expectStatus(detail, 200);
    expect(detail.body).toMatchObject({ status: 'DRAFT', archivedAt: null });
  });

  it('rejects negative prices and compare-at prices below the selling price', async () => {
    const negative = await staff('post', '/v1/staff/catalog/products').send({
      title: 'Negative price',
      variant: { title: 'Default', sku: `NEG-${randomUUID()}`, priceAmount: -1 },
    });
    expectError(negative, 400, 'VALIDATION_ERROR');

    const compareAt = await staff('post', '/v1/staff/catalog/products').send({
      title: 'Bad compare at',
      variant: {
        title: 'Default',
        sku: `CMP-${randomUUID()}`,
        priceAmount: 1000,
        compareAtAmount: 999,
      },
    });
    expectError(compareAt, 400, 'VALIDATION_ERROR');
  });

  it('validates and returns product attributes and optional variant weight', async () => {
    const product = await createProduct(owner, {
      attributes: { material: 'cotton', rating: 4.5, waterproof: false },
      variant: {
        title: 'Default',
        sku: `ATTR-${randomUUID()}`,
        priceAmount: 1000,
        weightGrams: 250,
      },
    });
    const detail = await staff('get', `/v1/staff/catalog/products/${product.id}`);
    expectStatus(detail, 200);
    expect(detail.body).toMatchObject({
      attributes: { material: 'cotton', rating: 4.5, waterproof: false },
      variants: [{ weightGrams: 250 }],
    });

    const tooMany = await staff('post', '/v1/staff/catalog/products').send({
      title: 'Too many attributes',
      attributes: Object.fromEntries(
        Array.from({ length: 21 }, (_, index) => [`key-${index}`, 'value']),
      ),
      variant: { title: 'Default', sku: `ATTR-MANY-${randomUUID()}`, priceAmount: 1000 },
    });
    expectError(tooMany, 400, 'VALIDATION_ERROR');
    const tooHeavy = await staff('post', '/v1/staff/catalog/products').send({
      title: 'Too heavy',
      variant: {
        title: 'Default',
        sku: `WEIGHT-${randomUUID()}`,
        priceAmount: 1000,
        weightGrams: 1_000_001,
      },
    });
    expectError(tooHeavy, 400, 'VALIDATION_ERROR');
  });

  it('allows at most 100 variants when two adds race at 99 variants', async () => {
    const product = await createProduct();
    await prisma.variant.createMany({
      data: Array.from({ length: 98 }, (_, index) => ({
        id: randomUUID(),
        storeId: owner.store.id,
        productId: product.id,
        title: `Existing ${index}`,
        sku: `CAP-${randomUUID()}`,
        priceAmount: 1000,
        trackStock: true,
        status: 'ACTIVE' as const,
      })),
    });
    const payload = (suffix: string) => ({
      title: `Concurrent ${suffix}`,
      sku: `CONCURRENT-${suffix}-${randomUUID()}`,
      priceAmount: 1000,
      quantityOnHand: 1,
    });
    const [first, second] = await Promise.all([
      staff('post', `/v1/staff/catalog/products/${product.id}/variants`).send(payload('one')),
      staff('post', `/v1/staff/catalog/products/${product.id}/variants`).send(payload('two')),
    ]);
    const statuses = [first.status, second.status].sort();
    expect(statuses, `responses=${JSON.stringify([first.body, second.body])}`).toEqual([201, 409]);
    expect(
      await prisma.variant.count({ where: { storeId: owner.store.id, productId: product.id } }),
    ).toBe(100);
  });

  it('supports category rules and returns 409 for categories with children or products', async () => {
    const root = await staff('post', '/v1/staff/catalog/categories').send({
      name: 'Root',
      slug: `root-${randomUUID()}`,
    });
    expectStatus(root, 201);
    const child = await staff('post', '/v1/staff/catalog/categories').send({
      name: 'Child',
      slug: `child-${randomUUID()}`,
      parentId: root.body.id,
    });
    expectStatus(child, 201);
    const childDelete = await staff('delete', `/v1/staff/catalog/categories/${root.body.id}`);
    expectError(childDelete, 409, 'CONFLICT');

    const product = await createProduct(owner, { categoryId: child.body.id });
    const productDelete = await staff('delete', `/v1/staff/catalog/categories/${child.body.id}`);
    expectError(productDelete, 409, 'CONFLICT');
    const moved = await staff('patch', `/v1/staff/catalog/categories/${child.body.id}/parent`).send(
      { parentId: null },
    );
    expectStatus(moved, 200);
    const renamed = await staff('patch', `/v1/staff/catalog/categories/${child.body.id}`).send({
      name: 'Renamed child',
    });
    expectStatus(renamed, 200);
    expect(product.id).toEqual(expect.any(String));
  });

  it('serializes five opposing category move races without creating a cycle', async () => {
    for (let round = 0; round < 5; round += 1) {
      const first = await staff('post', '/v1/staff/catalog/categories').send({
        name: `Race A ${round}`,
        slug: `race-a-${round}-${randomUUID()}`,
      });
      const second = await staff('post', '/v1/staff/catalog/categories').send({
        name: `Race B ${round}`,
        slug: `race-b-${round}-${randomUUID()}`,
      });
      expectStatus(first, 201);
      expectStatus(second, 201);
      const [moveA, moveB] = await Promise.all([
        staff('patch', `/v1/staff/catalog/categories/${first.body.id}/parent`).send({
          parentId: second.body.id,
        }),
        staff('patch', `/v1/staff/catalog/categories/${second.body.id}/parent`).send({
          parentId: first.body.id,
        }),
      ]);
      expect(
        [moveA.status, moveB.status].sort(),
        `responses=${JSON.stringify([moveA.body, moveB.body])}`,
      ).toEqual([200, 409]);
      const rejected = moveA.status === 409 ? moveA : moveB;
      expectError(rejected, 409, 'CONFLICT');
      const rows = await prisma.category.findMany({
        where: { storeId: owner.store.id, id: { in: [first.body.id, second.body.id] } },
        select: { id: true, parentId: true },
      });
      const byId = new Map(rows.map((row) => [row.id, row.parentId]));
      for (const row of rows) {
        const seen = new Set<string>();
        let parent = row.parentId;
        while (parent) {
          expect(seen.has(parent)).toBe(false);
          seen.add(parent);
          parent = byId.get(parent) ?? null;
        }
      }
    }
  });

  it('serializes five opposing longer-chain moves without creating a cycle', async () => {
    for (let round = 0; round < 5; round += 1) {
      const create = async (name: string, parentId?: string) => {
        const response = await staff('post', '/v1/staff/catalog/categories').send({
          name: `${name} ${round}`,
          slug: `${name.toLowerCase()}-${round}-${randomUUID()}`,
          ...(parentId ? { parentId } : {}),
        });
        expectStatus(response, 201);
        return response.body as { id: string };
      };
      const a = await create('A');
      const c = await create('C', a.id);
      const b = await create('B');
      const d = await create('D', b.id);
      const [moveA, moveB] = await Promise.all([
        staff('patch', `/v1/staff/catalog/categories/${a.id}/parent`).send({ parentId: d.id }),
        staff('patch', `/v1/staff/catalog/categories/${b.id}/parent`).send({ parentId: c.id }),
      ]);
      expect(
        [moveA.status, moveB.status].sort(),
        `responses=${JSON.stringify([moveA.body, moveB.body])}`,
      ).toEqual([200, 409]);
      const rejected = moveA.status === 409 ? moveA : moveB;
      expectError(rejected, 409, 'CONFLICT');
      const rows = await prisma.category.findMany({
        where: { storeId: owner.store.id, id: { in: [a.id, b.id, c.id, d.id] } },
        select: { id: true, parentId: true },
      });
      const byId = new Map(rows.map((row) => [row.id, row.parentId]));
      for (const row of rows) {
        const seen = new Set<string>();
        let parent = row.parentId;
        while (parent) {
          expect(seen.has(parent)).toBe(false);
          seen.add(parent);
          parent = byId.get(parent) ?? null;
        }
      }
    }
  });

  it('manages variants, deactivation, stock and images', async () => {
    const product = await createProduct();
    const variant = await staff('post', `/v1/staff/catalog/products/${product.id}/variants`).send({
      title: 'Second',
      sku: `SECOND-${randomUUID()}`,
      priceAmount: 2000,
      quantityOnHand: 3,
    });
    expectStatus(variant, 201);
    const updated = await staff('patch', `/v1/staff/catalog/variants/${variant.body.id}`).send({
      title: 'Updated second',
    });
    expectStatus(updated, 200);
    const stock = await staff('put', `/v1/staff/catalog/variants/${variant.body.id}/stock`).send({
      quantityOnHand: 9,
      allowBackorder: true,
      lowStockThreshold: 2,
    });
    expectStatus(stock, 200);
    const inactive = await staff(
      'post',
      `/v1/staff/catalog/variants/${variant.body.id}/deactivate`,
    );
    expectStatus(inactive, 201);
    const image = await staff('post', `/v1/staff/catalog/products/${product.id}/images`).send({
      url: 'https://example.test/image.jpg',
      altText: 'Product image',
      position: 0,
    });
    expectStatus(image, 201);
    const reordered = await staff(
      'patch',
      `/v1/staff/catalog/products/${product.id}/images/order`,
    ).send({ imageIds: [image.body.id] });
    expectStatus(reordered, 200);
    const removed = await staff(
      'delete',
      `/v1/staff/catalog/products/${product.id}/images/${image.body.id}`,
    );
    expectStatus(removed, 204);
  });

  it('rejects duplicate product slugs and variant SKUs within one store but permits them across stores', async () => {
    const slug = `duplicate-${randomUUID()}`;
    const sku = `DUP-${randomUUID()}`;
    await createProduct(owner, { slug, variant: { title: 'Default', sku, priceAmount: 1000 } });
    const duplicateSlug = await staff('post', '/v1/staff/catalog/products').send({
      title: 'Duplicate slug',
      slug,
      variant: { title: 'Default', sku: `OTHER-${randomUUID()}`, priceAmount: 1000 },
    });
    expectError(duplicateSlug, 409, 'CONFLICT');
    const duplicateSku = await staff('post', '/v1/staff/catalog/products').send({
      title: 'Duplicate SKU',
      variant: { title: 'Default', sku, priceAmount: 1000 },
    });
    expectError(duplicateSku, 409, 'CONFLICT');

    const other = await makeStore();
    const otherOwner = await makeOwner(other);
    const crossStore = await createProduct(otherOwner, {
      slug,
      variant: { title: 'Default', sku, priceAmount: 1000 },
    });
    expect(crossStore.slug).toBe(slug);
  });

  it('keeps title changes isolated from slugs, redirects old slugs, reclaims and isolates claims', async () => {
    const product = await createProduct(owner, {
      title: 'Original title',
      slug: `slug-alpha-${randomUUID()}`,
    });
    const originalSlug = product.slug;

    const titleChange = await staff('patch', `/v1/staff/catalog/products/${product.id}`).send({
      title: 'Renamed title',
    });
    expectStatus(titleChange, 200);
    expect(titleChange.body.slug).toBe(originalSlug);

    const draftOldSlugLookup = await request(app.getHttpServer())
      .get(`/v1/storefront/products/${originalSlug}`)
      .set('X-Store-Key', owner.store.key);
    expectStatus(draftOldSlugLookup, 404);

    expectStatus(await staff('post', `/v1/staff/catalog/products/${product.id}/publish`), 201);

    const beta = `slug-beta-${randomUUID()}`;
    const renameBeta = await staff('patch', `/v1/staff/catalog/products/${product.id}`).send({
      slug: beta,
    });
    expectStatus(renameBeta, 200);
    expect(renameBeta.body.slug).toBe(beta);
    const betaRedirect = await request(app.getHttpServer())
      .get(`/v1/storefront/products/${originalSlug}`)
      .set('X-Store-Key', owner.store.key);
    expectStatus(betaRedirect, 200);
    expect(betaRedirect.body).toMatchObject({ redirect: { slug: beta } });

    const gamma = `slug-gamma-${randomUUID()}`;
    const renameGamma = await staff('patch', `/v1/staff/catalog/products/${product.id}`).send({
      slug: gamma,
    });
    expectStatus(renameGamma, 200);
    for (const oldSlug of [originalSlug, beta]) {
      const redirect = await request(app.getHttpServer())
        .get(`/v1/storefront/products/${oldSlug}`)
        .set('X-Store-Key', owner.store.key);
      expectStatus(redirect, 200);
      expect(redirect.body).toMatchObject({ redirect: { slug: gamma } });
    }

    const reclaim = await staff('patch', `/v1/staff/catalog/products/${product.id}`).send({
      slug: originalSlug,
    });
    expectStatus(reclaim, 200);
    const gammaRedirect = await request(app.getHttpServer())
      .get(`/v1/storefront/products/${gamma}`)
      .set('X-Store-Key', owner.store.key);
    expectStatus(gammaRedirect, 200);
    expect(gammaRedirect.body).toMatchObject({ redirect: { slug: originalSlug } });

    const other = await createProduct(owner);
    const occupied = await staff('patch', `/v1/staff/catalog/products/${other.id}`).send({
      slug: originalSlug,
    });
    expectStatus(occupied, 409);

    const crossStore = await makeStore();
    const crossOwner = await makeOwner(crossStore);
    const crossProduct = await createProduct(crossOwner, {
      slug: originalSlug,
      variant: {
        title: 'Cross-store slug',
        sku: `CROSS-SLUG-${randomUUID()}`,
        priceAmount: 1000,
      },
    });
    expect(crossProduct.slug).toBe(originalSlug);

    const concurrentA = await createProduct(owner);
    const concurrentB = await createProduct(owner);
    const raceSlug = `slug-race-${randomUUID()}`;
    const race = await Promise.all([
      staff('patch', `/v1/staff/catalog/products/${concurrentA.id}`).send({ slug: raceSlug }),
      staff('patch', `/v1/staff/catalog/products/${concurrentB.id}`).send({ slug: raceSlug }),
    ]);
    expect(race.map(({ status }) => status).sort()).toEqual([200, 409]);
  });

  it('returns 404 for old slugs of draft and archived products', async () => {
    const draft = await createProduct(owner, { slug: `draft-old-${randomUUID()}` });
    const draftNew = `draft-new-${randomUUID()}`;
    expectStatus(
      await staff('patch', `/v1/staff/catalog/products/${draft.id}`).send({ slug: draftNew }),
      200,
    );
    const draftOldLookup = await request(app.getHttpServer())
      .get(`/v1/storefront/products/${draft.slug}`)
      .set('X-Store-Key', owner.store.key);
    expectStatus(draftOldLookup, 404);

    const archived = await createProduct(owner, { slug: `archived-old-${randomUUID()}` });
    const archivedNew = `archived-new-${randomUUID()}`;
    expectStatus(
      await staff('patch', `/v1/staff/catalog/products/${archived.id}`).send({
        slug: archivedNew,
      }),
      200,
    );
    expectStatus(await staff('post', `/v1/staff/catalog/products/${archived.id}/archive`), 201);
    for (const slug of [archived.slug, archivedNew]) {
      const archivedLookup = await request(app.getHttpServer())
        .get(`/v1/storefront/products/${slug}`)
        .set('X-Store-Key', owner.store.key);
      expectStatus(archivedLookup, 404);
    }
  });

  it('does not redirect a historical slug for an active product with no active variant', async () => {
    const original = await createProduct(owner, { slug: `inactive-only-${randomUUID()}` });
    expectStatus(await staff('post', `/v1/staff/catalog/products/${original.id}/publish`), 201);

    const variantId = (original.variants as Array<{ id: string }>)[0]!.id;
    expectStatus(await staff('post', `/v1/staff/catalog/variants/${variantId}/deactivate`), 201);

    const renamed = `inactive-only-renamed-${randomUUID()}`;
    expectStatus(
      await staff('patch', `/v1/staff/catalog/products/${original.id}`).send({ slug: renamed }),
      200,
    );

    const current = await request(app.getHttpServer())
      .get(`/v1/storefront/products/${renamed}`)
      .set('X-Store-Key', owner.store.key);
    expectStatus(current, 404);

    const historical = await request(app.getHttpServer())
      .get(`/v1/storefront/products/${original.slug}`)
      .set('X-Store-Key', owner.store.key);
    expectStatus(historical, 404);
  });

  it('keeps draft, archived and sold-out products out of storefront visibility', async () => {
    const draft = await createProduct(owner, { slug: `draft-${randomUUID()}` });
    const archived = await createProduct(owner, { slug: `archived-${randomUUID()}` });
    await staff('post', `/v1/staff/catalog/products/${archived.id}/archive`);
    const sold = await createProduct(owner, {
      slug: `sold-${randomUUID()}`,
      variant: {
        title: 'Default',
        sku: `SOLD-${randomUUID()}`,
        priceAmount: 1000,
        quantityOnHand: 0,
      },
    });
    const published = await staff('post', `/v1/staff/catalog/products/${sold.id}/publish`);
    expectStatus(published, 201);

    const list = await request(app.getHttpServer())
      .get('/v1/storefront/products')
      .set('X-Store-Key', owner.store.key);
    expectStatus(list, 200);
    const items = (
      list.body as { items: Array<{ id: string; inStock: boolean; priceRange: unknown }> }
    ).items;
    expect(items.some(({ id }) => id === draft.id)).toBe(false);
    expect(items.some(({ id }) => id === archived.id)).toBe(false);
    expect(items.find(({ id }) => id === sold.id)).toMatchObject({ id: sold.id, inStock: false });
    expect(JSON.stringify(list.body)).not.toContain(owner.store.id);
    expect(JSON.stringify(list.body)).not.toMatch(/quantityOnHand|stock|inventoryLevel/);

    for (const slug of [draft.slug, archived.slug]) {
      const detail = await request(app.getHttpServer())
        .get(`/v1/storefront/products/${slug}`)
        .set('X-Store-Key', owner.store.key);
      expectError(detail, 404, 'NOT_FOUND');
    }
  });

  it('applies storefront category, search, price and stock filters without exposing tenant data', async () => {
    const category = await request(app.getHttpServer())
      .post('/v1/staff/catalog/categories')
      .set('Authorization', `Bearer ${owner.token}`)
      .set('X-Store-Key', owner.store.key)
      .send({ name: 'Filter category', slug: `filter-${randomUUID()}` });
    expectStatus(category, 201);
    const product = await createProduct(owner, {
      title: 'Unique filter product',
      categoryId: category.body.id,
      variant: {
        title: 'Default',
        sku: `FILTER-${randomUUID()}`,
        priceAmount: 5000,
        quantityOnHand: 2,
      },
    });
    await staff('post', `/v1/staff/catalog/products/${product.id}/publish`);
    const base = '/v1/storefront/products';
    for (const query of [
      `?category=${category.body.slug}`,
      '?search=Unique%20filter',
      '?minPrice=4000&maxPrice=6000',
      '?inStock=true',
    ]) {
      const response = await request(app.getHttpServer())
        .get(`${base}${query}`)
        .set('X-Store-Key', owner.store.key);
      expectStatus(response, 200);
      expect(JSON.stringify(response.body)).not.toContain(owner.store.id);
      expect(JSON.stringify(response.body)).not.toMatch(/quantityOnHand|stock|inventoryLevel/);
    }
  });

  it('paginates price sorts in both directions without equal-price gaps or duplicates', async () => {
    const prices = [1000, 1000, 2000, 3000, 4000, 4000];
    const priced: Array<{ id: string }> = [];
    for (const [index, priceAmount] of prices.entries()) {
      const product = await createProduct(owner, {
        title: `Price sort ${index}`,
        slug: `price-sort-${index}-${randomUUID()}`,
        variant: {
          title: 'Default',
          sku: `PRICE-SORT-${index}-${randomUUID()}`,
          priceAmount,
          quantityOnHand: 5,
        },
      });
      expectStatus(await staff('post', `/v1/staff/catalog/products/${product.id}/publish`), 201);
      priced.push(product);
    }

    const unpriced = await createProduct(owner, {
      title: 'Unpriced public fixture',
      slug: `unpriced-sort-${randomUUID()}`,
      variant: {
        title: 'Default',
        sku: `UNPRICED-SORT-${randomUUID()}`,
        priceAmount: 500,
        quantityOnHand: 5,
      },
    });
    expectStatus(await staff('post', `/v1/staff/catalog/products/${unpriced.id}/publish`), 201);
    const unpricedDetail = await staff('get', `/v1/staff/catalog/products/${unpriced.id}`);
    expectStatus(unpricedDetail, 200);
    const unpricedVariantId = (unpricedDetail.body as { variants: Array<{ id: string }> })
      .variants[0]!.id;
    expectStatus(
      await staff('post', `/v1/staff/catalog/variants/${unpricedVariantId}/deactivate`),
      201,
    );

    const collectPages = async (sort: 'price_asc' | 'price_desc') => {
      const ids: string[] = [];
      const minimums: number[] = [];
      let cursor: string | undefined;
      for (let pageIndex = 0; pageIndex < 20; pageIndex += 1) {
        const response = await request(app.getHttpServer())
          .get('/v1/storefront/products')
          .query({
            sort,
            limit: 2,
            ...(cursor ? { cursor } : {}),
          })
          .set('X-Store-Key', owner.store.key);
        expectStatus(response, 200);
        const body = response.body as {
          items: Array<{ id: string; priceRange: { min: { amount: number } } }>;
          nextCursor: string | null;
        };
        ids.push(...body.items.map(({ id }) => id));
        minimums.push(...body.items.map(({ priceRange }) => priceRange.min.amount));
        cursor = body.nextCursor ?? undefined;
        if (!cursor) break;
        expect(pageIndex).toBeLessThan(19);
      }
      return { ids, minimums };
    };

    const ascending = await collectPages('price_asc');
    const descending = await collectPages('price_desc');
    expect(new Set(ascending.ids).size).toBe(ascending.ids.length);
    expect(new Set(descending.ids).size).toBe(descending.ids.length);
    expect([...ascending.ids].sort()).toEqual([...descending.ids].sort());
    expect(ascending.ids).not.toContain(unpriced.id);
    expect(descending.ids).not.toContain(unpriced.id);
    expect(ascending.ids).toHaveLength(priced.length);
    expect(descending.ids).toHaveLength(priced.length);
    expect(ascending.minimums).toEqual([...ascending.minimums].sort((a, b) => a - b));
    expect(descending.minimums).toEqual([...descending.minimums].sort((a, b) => b - a));

    const ascPage = await request(app.getHttpServer())
      .get('/v1/storefront/products')
      .query({ sort: 'price_asc', limit: 2 })
      .set('X-Store-Key', owner.store.key)
      .expect(200);
    const ascCursor = (ascPage.body as { nextCursor: string }).nextCursor;

    const mismatched = await request(app.getHttpServer())
      .get('/v1/storefront/products')
      .query({ sort: 'price_desc', limit: 2, cursor: ascCursor })
      .set('X-Store-Key', owner.store.key);
    expectStatus(mismatched, 400);
    expect(mismatched.body.error.code).toBe('INVALID_CURSOR');

    const tampered = await request(app.getHttpServer())
      .get('/v1/storefront/products')
      .query({ sort: 'price_asc', limit: 2, cursor: `${ascCursor}x` })
      .set('X-Store-Key', owner.store.key);
    expectStatus(tampered, 400);
    expect(tampered.body.error.code).toBe('INVALID_CURSOR');

    const otherStore = await makeStore();
    const otherOwner = await makeOwner(otherStore);
    const crossStore = await request(app.getHttpServer())
      .get('/v1/storefront/products')
      .query({ sort: 'price_asc', limit: 2, cursor: ascCursor })
      .set('X-Store-Key', otherOwner.store.key);
    expectStatus(crossStore, 400);
    expect(crossStore.body.error.code).toBe('INVALID_CURSOR');

    expectStatus(
      await request(app.getHttpServer())
        .get('/v1/storefront/products')
        .query({ limit: 51 })
        .set('X-Store-Key', owner.store.key),
      400,
    );
    const maxPage = await request(app.getHttpServer())
      .get('/v1/storefront/products')
      .query({ limit: 50 })
      .set('X-Store-Key', owner.store.key);
    expectStatus(maxPage, 200);
    expect((maxPage.body as { items: unknown[] }).items.length).toBeLessThanOrEqual(50);
  });

  it('shows allow-backorder variants with zero tracked stock as sold out', async () => {
    const product = await createProduct(owner, {
      slug: `backorder-visible-${randomUUID()}`,
      variant: {
        title: 'Backorder visible',
        sku: `BACKORDER-VISIBLE-${randomUUID()}`,
        priceAmount: 1500,
        quantityOnHand: 0,
        allowBackorder: true,
      },
    });
    expectStatus(await staff('post', `/v1/staff/catalog/products/${product.id}/publish`), 201);

    const list = await request(app.getHttpServer())
      .get('/v1/storefront/products')
      .set('X-Store-Key', owner.store.key);
    expectStatus(list, 200);
    expect(
      (list.body as { items: Array<{ id: string; inStock: boolean }> }).items.find(
        ({ id }) => id === product.id,
      ),
    ).toMatchObject({ id: product.id, inStock: false });

    const detail = await request(app.getHttpServer())
      .get(`/v1/storefront/products/${product.slug}`)
      .set('X-Store-Key', owner.store.key);
    expectStatus(detail, 200);
    expect((detail.body as { variants: Array<{ inStock: boolean }> }).variants[0]?.inStock).toBe(
      false,
    );
  });
});
