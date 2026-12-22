import { randomUUID } from 'node:crypto';
import request, { type Response, type Test } from 'supertest';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppConfigService } from '../src/config/config.service.js';
import { PrismaService } from '../src/infra/database/prisma.service.js';
import { confirmationToken } from '../src/modules/orders/order-confirmation.js';
import { hashCartToken } from '../src/modules/cart/cart-token.js';
import { createTestApp, closeTestApp } from './support/create-test-app.js';
import { buildMatrixFixtures, type MatrixFixtures } from './isolation/matrix-fixtures.js';

const body = {
  contact: { email: 'buyer@example.test', name: 'Race Buyer', phone: '9800000000' },
  shippingAddress: { line1: '1 Demo Street', city: 'Kathmandu', countryCode: 'NP' },
  paymentMethod: 'CASH_ON_DELIVERY' as const,
};

describe('Phase 8e checkout and order safety', () => {
  let app: NestExpressApplication;
  let db: PrismaService;
  let fixtures: MatrixFixtures;
  let storeKey: string;
  let storeId: string;
  let customerToken: string;
  let secret: string;
  let requestSequence = 0;

  beforeAll(async () => {
    process.env.TRUST_PROXY = 'true';
    process.env.RATE_LIMIT_MAX = '1000000';
    process.env.AUTH_RATE_LIMIT_MAX = '1000000';
    app = await createTestApp({ beforeInit: (testApp) => testApp.set('trust proxy', true) });
    db = app.get(PrismaService);
    fixtures = await buildMatrixFixtures(app);
    storeKey = fixtures.keys.own!;
    storeId = fixtures.ids.stores[0]!;
    customerToken = fixtures.tokens.customerA!;
    secret = app.get(AppConfigService).settings.ORDER_CONFIRMATION_SECRET;
    await db.storeSettings.updateMany({
      where: { storeId: { in: fixtures.ids.stores } },
      data: { cashOnDeliveryEnabled: true, flatShippingAmount: 15000, freeShippingThreshold: null },
    });
  });

  afterAll(async () => {
    if (fixtures) await fixtures.cleanup();
    await closeTestApp(app);
  });

  async function catalog(quantityOnHand = 8, trackStock = true) {
    const fixture = await fixtures.createCatalogFixture('A', 'phase8e-active');
    await db.variant.update({ where: { id: fixture.variantId }, data: { trackStock } });
    await db.inventoryLevel.update({
      where: { storeId_variantId: { storeId, variantId: fixture.variantId } },
      data: { quantityOnHand },
    });
    return fixture;
  }

  async function expectStatus(
    responsePromise: Promise<Response> | Test,
    expected: number,
    label: string,
  ): Promise<Response> {
    const response = await responsePromise;
    if (response.status !== expected) {
      throw new Error(
        `${label}: expected ${expected}, got ${response.status}; body=${JSON.stringify(response.body)}`,
      );
    }
    return response;
  }

  type HttpMethod = 'get' | 'post' | 'put' | 'patch' | 'delete';

  function requestForTest(method: HttpMethod, path: string): Test {
    requestSequence += 1;
    const client = request(app.getHttpServer());
    return client[method](path).set(
      'X-Forwarded-For',
      `198.51.100.${((requestSequence - 1) % 250) + 1}`,
    );
  }

  function expectRace(responses: Response[], expectedStatuses: number[], label: string): void {
    const details = responses.map((response) => ({
      status: response.status,
      error: response.body?.error?.code ?? null,
    }));
    const message = `${label}: ${JSON.stringify(details)}`;
    expect(
      details.map((detail) => detail.status).sort((a, b) => a - b),
      message,
    ).toEqual([...expectedStatuses].sort((a, b) => a - b));
    expect(responses.filter((response) => response.status === 201).length, message).toBe(
      expectedStatuses.filter((status) => status === 201).length,
    );
    expect(
      responses.some((response) => response.status === 429),
      message,
    ).toBe(false);
  }

  async function cleanupOrderRows(additionalStoreIds: string[] = []) {
    const where = { storeId: { in: [storeId, ...additionalStoreIds] } };
    await db.checkoutIdempotency.deleteMany({ where });
    await db.orderEvent.deleteMany({ where });
    await db.orderItem.deleteMany({ where });
    await db.order.deleteMany({ where });
    await db.cartItem.deleteMany({ where });
    await db.cart.deleteMany({ where });
  }

  async function cart(variantId: string, quantity = 1, customer = false) {
    let call = requestForTest('post', '/v1/cart').set('X-Store-Key', storeKey);
    if (customer) call = call.set('Authorization', `Bearer ${customerToken}`);
    const created = await expectStatus(call.send({}), 201, 'cart create');
    let add = requestForTest('post', '/v1/cart/items')
      .set('X-Store-Key', storeKey)
      .set('X-Cart-Token', created.body.cartToken)
      .send({ variantId, quantity });
    if (customer) add = add.set('Authorization', `Bearer ${customerToken}`);
    await expectStatus(add, 200, 'cart add');
    return created.body.cartToken as string;
  }

  function checkout(
    token: string,
    key: string = randomUUID(),
    patch: Record<string, unknown> = {},
    customer = false,
  ): Test {
    let call = requestForTest('post', '/v1/checkout/orders')
      .set('X-Store-Key', storeKey)
      .set('X-Cart-Token', token)
      .set('Idempotency-Key', key)
      .send({ ...body, ...patch });
    if (customer) call = call.set('Authorization', `Bearer ${customerToken}`);
    return call;
  }

  async function cartInStore(selectedStore: 'A' | 'B', variantId: string, quantity = 1) {
    const key = selectedStore === 'A' ? storeKey : fixtures.keys.other!;
    const created = await expectStatus(
      requestForTest('post', '/v1/cart').set('X-Store-Key', key).send({}),
      201,
      `cart create ${selectedStore}`,
    );
    await expectStatus(
      requestForTest('post', '/v1/cart/items')
        .set('X-Store-Key', key)
        .set('X-Cart-Token', created.body.cartToken)
        .send({ variantId, quantity }),
      200,
      `cart add ${selectedStore}`,
    );
    return created.body.cartToken as string;
  }

  function checkoutInStore(selectedStore: 'A' | 'B', token: string, key = randomUUID()) {
    const keyHeader = selectedStore === 'A' ? storeKey : fixtures.keys.other!;
    return requestForTest('post', '/v1/checkout/orders')
      .set('X-Store-Key', keyHeader)
      .set('X-Cart-Token', token)
      .set('Idempotency-Key', key)
      .send(body);
  }

  // Tier 1 safety cells below repeat five times to expose lock-order and replay races.

  it('last-unit race makes one order and leaves stock at zero', async () => {
    for (let round = 0; round < 5; round += 1) {
      const product = await catalog(1);
      const carts = await Promise.all([cart(product.variantId), cart(product.variantId)]);
      const responses = await Promise.all(
        carts.map((token, index) => checkout(token, `last-unit-${round}-${index}`)),
      );
      expectRace(responses, [201, 409], 'last-unit race');
      expect(
        (
          await db.inventoryLevel.findUniqueOrThrow({
            where: { storeId_variantId: { storeId, variantId: product.variantId } },
          })
        ).quantityOnHand,
      ).toBe(0);
      expect(
        await db.order.count({
          where: { cart: { cartItems: { some: { variantId: product.variantId } } } },
        }),
      ).toBe(1);
      await cleanupOrderRows();
      await product.cleanup();
    }
  });

  it('overlapping carts in opposite line order do not oversell or deadlock', async () => {
    for (let round = 0; round < 5; round += 1) {
      const a = await catalog(4);
      const b = await catalog(4);
      const [cartA, cartB] = await Promise.all([cart(a.variantId), cart(b.variantId)]);
      const add = async (token: string, first: string, second: string) => {
        await expectStatus(
          requestForTest('post', '/v1/cart/items')
            .set('X-Store-Key', storeKey)
            .set('X-Cart-Token', token)
            .send({ variantId: first, quantity: 2 }),
          200,
          'overlap first cart add',
        );
        await expectStatus(
          requestForTest('post', '/v1/cart/items')
            .set('X-Store-Key', storeKey)
            .set('X-Cart-Token', token)
            .send({ variantId: second, quantity: 2 }),
          200,
          'overlap second cart add',
        );
      };
      await Promise.all([
        add(cartA, a.variantId, b.variantId),
        add(cartB, b.variantId, a.variantId),
      ]);
      const responses = await Promise.all([
        checkout(cartA, `overlap-${round}-a`),
        checkout(cartB, `overlap-${round}-b`),
      ]);
      expectRace(responses, [201, 409], 'overlapping carts');
      for (const variantId of [a.variantId, b.variantId])
        expect(
          (
            await db.inventoryLevel.findUniqueOrThrow({
              where: { storeId_variantId: { storeId, variantId } },
            })
          ).quantityOnHand,
        ).toBeGreaterThanOrEqual(0);
      await cleanupOrderRows();
      await a.cleanup();
      await b.cleanup();
    }
  });

  it('rolls back all stock and keeps the cart usable after a partial failure', async () => {
    for (let round = 0; round < 5; round += 1) {
      const a = await catalog(4);
      const b = await catalog(4);
      const token = await cart(a.variantId, 1);
      await expectStatus(
        requestForTest('post', '/v1/cart/items')
          .set('X-Store-Key', storeKey)
          .set('X-Cart-Token', token)
          .send({ variantId: b.variantId, quantity: 1 }),
        200,
        'rollback second cart add',
      );
      const before = await db.inventoryLevel.findUniqueOrThrow({
        where: { storeId_variantId: { storeId, variantId: a.variantId } },
      });
      const cartRow = await db.cart.findFirstOrThrow({
        where: { storeId, tokenHash: hashCartToken(token) },
        select: { id: true, status: true },
      });
      const secondItem = await db.cartItem.findFirstOrThrow({
        where: { cartId: cartRow.id, variantId: b.variantId },
      });
      const orderCountBefore = await db.order.count({ where: { storeId } });
      const idempotencyCountBefore = await db.checkoutIdempotency.count({ where: { storeId } });
      const counterBefore = await db.orderCounter.findUniqueOrThrow({ where: { storeId } });
      await db.inventoryLevel.update({
        where: { storeId_variantId: { storeId, variantId: b.variantId } },
        data: { quantityOnHand: 0 },
      });
      const failed = await expectStatus(
        checkout(token, `rollback-${round}`),
        409,
        'partial checkout',
      );
      expect(
        failed.body.error.details?.some((d: { variantId?: string }) => d.variantId === b.variantId),
      ).toBe(true);
      expect(
        failed.body.error.details?.find(
          (d: { variantId?: string; issue?: string }) => d.variantId === b.variantId,
        )?.issue,
      ).toBe('OUT_OF_STOCK');
      expect(
        (await db.inventoryLevel.findUniqueOrThrow({ where: { id: before.id } })).quantityOnHand,
      ).toBe(before.quantityOnHand);
      expect(cartRow.status).toBe('ACTIVE');
      expect(
        await db.cart.findUniqueOrThrow({ where: { storeId_id: { storeId, id: cartRow.id } } }),
      ).toMatchObject({
        status: 'ACTIVE',
      });
      await expectStatus(
        requestForTest('patch', `/v1/cart/items/${secondItem.id}`)
          .set('X-Store-Key', storeKey)
          .set('X-Cart-Token', token)
          .send({ quantity: 1 }),
        200,
        'rollback cart edit after failure',
      );
      expect(await db.order.count({ where: { storeId } })).toBe(orderCountBefore);
      expect(await db.checkoutIdempotency.count({ where: { storeId } })).toBe(
        idempotencyCountBefore,
      );
      expect((await db.orderCounter.findUniqueOrThrow({ where: { storeId } })).lastNumber).toBe(
        counterBefore.lastNumber,
      );
      await db.inventoryLevel.update({
        where: { storeId_variantId: { storeId, variantId: b.variantId } },
        data: { quantityOnHand: 1 },
      });
      await expectStatus(checkout(token, `rollback-${round}`), 201, 'fixed retry checkout');
      await cleanupOrderRows();
      await a.cleanup();
      await b.cleanup();
    }
  });

  it('replays identical concurrent requests and rejects different keys on one cart', async () => {
    for (let round = 0; round < 5; round += 1) {
      const product = await catalog(5);
      const token = await cart(product.variantId);
      const same = await Promise.all([
        checkout(token, `same-key-${round}`),
        checkout(token, `same-key-${round}`),
      ]);
      expectRace(same, [200, 201], 'identical replay race');
      expect(same[0]!.body.id).toBe(same[1]!.body.id);
      expect(same[0]!.body.confirmationToken).toBe(same[1]!.body.confirmationToken);
      const other = await cart(product.variantId);
      const different = await Promise.all([
        checkout(other, `different-${round}-a`),
        checkout(other, `different-${round}-b`),
      ]);
      expectRace(different, [201, 409], 'different-key race');
      expect(different.map((r) => r.body.error?.code ?? '').sort()).toEqual([
        '',
        'CART_ALREADY_CHECKED_OUT',
      ]);
      await cleanupOrderRows();
      await product.cleanup();
    }
  });

  it('keeps idempotency keys store-local, rejects tampered money fields, and preserves snapshots', async () => {
    const product = await catalog(5);
    const token = await cart(product.variantId, 1, true);
    const key = `store-local-${randomUUID()}`;
    const first = await expectStatus(checkout(token, key, {}, true), 201, 'snapshot checkout');
    const before = first.body.items[0];
    await db.variant.update({
      where: { id: product.variantId },
      data: {
        priceAmount: before.unitPrice.amount + 99999,
        sku: 'changed-sku',
        title: 'Changed variant',
      },
    });
    await db.product.update({
      where: {
        id: (
          await db.variant.findUniqueOrThrow({
            where: { id: product.variantId },
            select: { productId: true },
          })
        ).productId,
      },
      data: { title: 'Changed product' },
    });
    const replay = await expectStatus(checkout(token, key, {}, true), 200, 'snapshot replay');
    expect(replay.body).toEqual(first.body);
    const changed = await expectStatus(
      checkout(token, key, { shippingAddress: { ...body.shippingAddress, city: 'Pokhara' } }, true),
      409,
      'changed idempotency request',
    );
    expect(changed.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');

    const inventoryBeforeValidation = await db.inventoryLevel.findUniqueOrThrow({
      where: { storeId_variantId: { storeId, variantId: product.variantId } },
    });
    const orderCountBeforeValidation = await db.order.count({ where: { storeId } });
    const idempotencyCountBeforeValidation = await db.checkoutIdempotency.count({
      where: { storeId },
    });
    const tamperedFields: Array<{ label: string; patch: Record<string, unknown> }> = [
      { label: 'tampered total', patch: { total: 1 } },
      { label: 'tampered unitPrice', patch: { unitPrice: 1 } },
      { label: 'tampered customerId', patch: { customerId: randomUUID() } },
      { label: 'tampered storeId', patch: { storeId: randomUUID() } },
      { label: 'tampered paymentStatus', patch: { paymentStatus: 'PAID' } },
    ];
    for (const { label, patch } of tamperedFields) {
      const tampered = await expectStatus(
        checkout(token, `validation-${randomUUID()}`, patch, true),
        400,
        label,
      );
      expect(tampered.body.error.code).toBe('VALIDATION_ERROR');
      expect(await db.order.count({ where: { storeId } })).toBe(orderCountBeforeValidation);
      expect(await db.checkoutIdempotency.count({ where: { storeId } })).toBe(
        idempotencyCountBeforeValidation,
      );
      expect(
        (
          await db.inventoryLevel.findUniqueOrThrow({
            where: { storeId_variantId: { storeId, variantId: product.variantId } },
          })
        ).quantityOnHand,
      ).toBe(inventoryBeforeValidation.quantityOnHand);
    }
    const tamperedReuse = await expectStatus(
      checkout(token, key, { total: 1 }, true),
      400,
      'tampered reused idempotency request',
    );
    expect(tamperedReuse.body.error.code).toBe('VALIDATION_ERROR');
    const cartId = (
      await db.cart.findUniqueOrThrow({
        where: { storeId_tokenHash: { storeId, tokenHash: hashCartToken(token) } },
        select: { id: true },
      })
    ).id;
    await db.cart.update({
      where: { storeId_id: { storeId, id: cartId } },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await expectStatus(checkout(token, key, {}, true), 200, 'expired replay');
    const guest = await cart(product.variantId);
    const guestResult = await expectStatus(
      checkout(guest, `guest-email-${randomUUID()}`, {
        contact: { ...body.contact, email: 'customer@example.test' },
      }),
      201,
      'guest checkout',
    );
    expect(guestResult.body.customerId).toBeUndefined();
    await cleanupOrderRows();
    await product.cleanup();
  });

  it('returns the documented status and ownership behavior for COD, untracked stock and guest receipts', async () => {
    const product = await catalog(0, false);
    const token = await cart(product.variantId, 10);
    const before = await db.inventoryLevel.findUniqueOrThrow({
      where: { storeId_variantId: { storeId, variantId: product.variantId } },
    });
    const order = await expectStatus(
      checkout(token, `untracked-${randomUUID()}`),
      201,
      'untracked checkout',
    );
    expect(
      (await db.inventoryLevel.findUniqueOrThrow({ where: { id: before.id } })).quantityOnHand,
    ).toBe(before.quantityOnHand);
    const tokenValue = confirmationToken(secret, storeId, order.body.id);
    await expectStatus(
      requestForTest('get', `/v1/checkout/orders/${order.body.id}`)
        .set('X-Store-Key', storeKey)
        .set('X-Order-Token', tokenValue),
      200,
      'guest receipt',
    );
    for (const supplied of [
      '',
      'wrong',
      confirmationToken(secret, fixtures.ids.stores[1]!, order.body.id),
    ]) {
      const response = await expectStatus(
        requestForTest('get', `/v1/checkout/orders/${order.body.id}`)
          .set('X-Store-Key', storeKey)
          .set('X-Order-Token', supplied),
        404,
        `guest token ${supplied || 'missing'}`,
      );
      expect(response.body.error.code).toBe('ORDER_NOT_FOUND');
    }
    await cleanupOrderRows();
    await product.cleanup();
  });

  it('allocates consecutive order numbers and rejects tampered fields and disabled COD', async () => {
    const product = await catalog(10);
    const counterBefore = await db.orderCounter.findUniqueOrThrow({ where: { storeId } });
    const carts = await Promise.all(Array.from({ length: 5 }, () => cart(product.variantId)));
    const results = await Promise.all(carts.map((token) => checkout(token)));
    expectRace(results, [201, 201, 201, 201, 201], 'order-number concurrency');
    expect(results.map((result) => result.body.orderNumber).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 5 }, (_, index) => counterBefore.lastNumber + index + 1),
    );
    const tampered = await expectStatus(
      checkout(await cart(product.variantId), randomUUID(), {
        unitPrice: 1,
        total: 1,
        customerId: randomUUID(),
        storeId,
        paymentStatus: 'PAID',
      }),
      400,
      'tampered checkout body',
    );
    expect(tampered.body.error.code).toBe('VALIDATION_ERROR');
    await db.storeSettings.update({ where: { storeId }, data: { cashOnDeliveryEnabled: false } });
    const disabled = await expectStatus(
      checkout(await cart(product.variantId)),
      409,
      'COD-disabled checkout',
    );
    expect(disabled.body.error.code).toBe('PAYMENT_METHOD_UNAVAILABLE');
    expect((await db.cart.findFirstOrThrow({ where: { storeId, status: 'ACTIVE' } })).status).toBe(
      'ACTIVE',
    );
    await db.storeSettings.update({ where: { storeId }, data: { cashOnDeliveryEnabled: true } });
    await cleanupOrderRows();
    await product.cleanup();
  });

  it('cancels concurrently once and restores tracked stock once', async () => {
    const product = await catalog(3);
    const placed = await expectStatus(
      checkout(await cart(product.variantId, 1, true), randomUUID(), {}, true),
      201,
      'cancel checkout',
    );
    const cancel = () =>
      requestForTest('patch', `/v1/staff/orders/${placed.body.id}/fulfilment`)
        .set('Authorization', `Bearer ${fixtures.tokens.staffOwnerA}`)
        .send({ status: 'CANCELLED' });
    const responses = await Promise.all([cancel(), cancel()]);
    expectRace(responses, [200, 409], 'concurrent cancellation');
    expect(
      (
        await db.inventoryLevel.findUniqueOrThrow({
          where: { storeId_variantId: { storeId, variantId: product.variantId } },
        })
      ).quantityOnHand,
    ).toBe(3);
    expect(
      await db.orderEvent.count({
        where: { orderId: placed.body.id, type: 'STATUS_CHANGED', toFulfilmentStatus: 'CANCELLED' },
      }),
    ).toBe(1);
    await cleanupOrderRows();
    await product.cleanup();
  });

  it('keeps the same idempotency key independent between stores and rejects reuse on another cart', async () => {
    const a = await catalog(4);
    const b = await fixtures.createCatalogFixture('B', 'phase8e-active');
    await db.inventoryLevel.update({
      where: { storeId_variantId: { storeId: fixtures.ids.stores[1]!, variantId: b.variantId } },
      data: { quantityOnHand: 4 },
    });
    const key = randomUUID();
    const [first, second] = await Promise.all([
      checkoutInStore('A', await cart(a.variantId), key),
      checkoutInStore('B', await cartInStore('B', b.variantId), key),
    ]);
    await expectStatus(Promise.resolve(first), 201, 'Store A same-key checkout');
    await expectStatus(Promise.resolve(second), 201, 'Store B same-key checkout');
    const reused = await expectStatus(
      checkout(await cart(a.variantId), key),
      409,
      'cross-cart idempotency',
    );
    expect(reused.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
    await cleanupOrderRows([fixtures.ids.stores[1]!]);
    await a.cleanup();
    await b.cleanup();
  });

  it('hides another same-store customer order and preserves copied snapshots in reads', async () => {
    const product = await catalog(4);
    const placed = await expectStatus(
      checkout(await cart(product.variantId, 1, true), randomUUID(), {}, true),
      201,
      'customer checkout',
    );
    const other = await fixtures.freshCustomerPrincipal('A');
    const hidden = await expectStatus(
      requestForTest('get', `/v1/customer/orders/${placed.body.id}`)
        .set('X-Store-Key', storeKey)
        .set('Authorization', `Bearer ${other.token}`),
      404,
      'other customer order read',
    );
    expect(hidden.body.error.code).toBe('ORDER_NOT_FOUND');
    const guestToken = confirmationToken(secret, storeId, placed.body.id);
    const guest = await expectStatus(
      requestForTest('get', `/v1/checkout/orders/${placed.body.id}`)
        .set('X-Store-Key', storeKey)
        .set('X-Order-Token', guestToken),
      200,
      'guest snapshot read',
    );
    const staff = await expectStatus(
      requestForTest('get', `/v1/staff/orders/${placed.body.id}`).set(
        'Authorization',
        `Bearer ${fixtures.tokens.staffOwnerA}`,
      ),
      200,
      'staff snapshot read',
    );
    expect(guest.body.items[0].productTitle).toBe(staff.body.items[0].productTitle);
    await db.product.update({
      where: {
        id: (
          await db.variant.findUniqueOrThrow({
            where: { id: product.variantId },
            select: { productId: true },
          })
        ).productId,
      },
      data: { title: 'Post-purchase title' },
    });
    const reread = await expectStatus(
      requestForTest('get', `/v1/checkout/orders/${placed.body.id}`)
        .set('X-Store-Key', storeKey)
        .set('X-Order-Token', guestToken),
      200,
      'guest snapshot reread',
    );
    expect(reread.body.items[0].productTitle).not.toBe('Post-purchase title');
    await cleanupOrderRows();
    await product.cleanup();
  });

  it('rejects cart edits after conversion and cancellation from SHIPPED', async () => {
    const product = await catalog(3);
    const token = await cart(product.variantId);
    const placed = await expectStatus(checkout(token), 201, 'cart edit checkout');
    const cartRow = await db.cart.findUniqueOrThrow({
      where: { storeId_tokenHash: { storeId, tokenHash: hashCartToken(token) } },
    });
    const item = await db.cartItem.findFirstOrThrow({ where: { cartId: cartRow.id } });
    await expectStatus(
      requestForTest('patch', `/v1/cart/items/${item.id}`)
        .set('X-Store-Key', storeKey)
        .set('X-Cart-Token', token)
        .send({ quantity: 2 }),
      404,
      'converted cart edit',
    );
    const staff = `Bearer ${fixtures.tokens.staffOwnerA}`;
    await expectStatus(
      requestForTest('patch', `/v1/staff/orders/${placed.body.id}/fulfilment`)
        .set('Authorization', staff)
        .send({ status: 'PROCESSING' }),
      200,
      'processing transition',
    );
    await expectStatus(
      requestForTest('patch', `/v1/staff/orders/${placed.body.id}/fulfilment`)
        .set('Authorization', staff)
        .send({ status: 'SHIPPED' }),
      200,
      'shipped transition',
    );
    const cancelled = await expectStatus(
      requestForTest('patch', `/v1/staff/orders/${placed.body.id}/fulfilment`)
        .set('Authorization', staff)
        .send({ status: 'CANCELLED' }),
      409,
      'shipped cancellation',
    );
    expect(cancelled.body.error.code).toBe('INVALID_ORDER_TRANSITION');
    await cleanupOrderRows();
    await product.cleanup();
  });
});
