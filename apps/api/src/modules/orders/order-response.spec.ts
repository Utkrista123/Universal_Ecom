import { describe, expect, it } from 'vitest';
import type { OrderModel, OrderItemModel } from '../../infra/database/db-types.js';
import { orderResponse, placementReceipt } from './order-response.js';
import {
  liveOrder,
  fulfilmentBody,
  orderListQuery,
  staffOrderListQuery,
} from './order-read.schemas.js';

const id = '019b1234-5678-7000-8000-123456789012';
const now = new Date('2026-12-22T12:00:00.000Z');
const order: OrderModel & { orderItems: OrderItemModel[] } = {
  id,
  storeId: id,
  cartId: id,
  customerId: null,
  orderNumber: 1001,
  contactName: 'Test Customer',
  contactEmail: 'customer@example.test',
  contactPhone: '9800000000',
  shippingAddressLine1: '1 Test Street',
  shippingAddressLine2: null,
  shippingCity: 'Kathmandu',
  shippingDistrict: null,
  shippingProvince: null,
  shippingPostalCode: null,
  shippingCountryCode: 'NP',
  paymentMethod: 'CASH_ON_DELIVERY',
  paymentStatus: 'PAID',
  fulfilmentStatus: 'DELIVERED',
  currency: 'NPR',
  subtotalAmount: 3000,
  shippingAmount: 500,
  taxAmount: 0,
  totalAmount: 3500,
  customerNote: null,
  placedAt: now,
  createdAt: now,
  updatedAt: now,
  cancelledAt: null,
  orderItems: [
    {
      id,
      storeId: id,
      orderId: id,
      variantId: null,
      productTitle: 'Copied title',
      variantTitle: 'Copied variant',
      sku: 'COPIED-SKU',
      imageUrl: 'https://example.test/copied.png',
      unitPriceAmount: 1000,
      quantity: 3,
      lineTotalAmount: 3000,
      taxAmount: 0,
    },
  ],
};

describe('live orders and original placement receipts', () => {
  it('returns copied values and live statuses without internal identifiers or tokens', () => {
    const response = liveOrder.parse(orderResponse(order));
    expect(response.paymentStatus).toBe('PAID');
    expect(response.fulfilmentStatus).toBe('DELIVERED');
    expect(response.items[0]).toEqual({
      productTitle: 'Copied title',
      variantTitle: 'Copied variant',
      sku: 'COPIED-SKU',
      imageUrl: 'https://example.test/copied.png',
      unitPrice: { amount: 1000, currency: 'NPR' },
      quantity: 3,
      lineTotal: { amount: 3000, currency: 'NPR' },
    });
    expect(Object.keys(response).sort()).toEqual(
      [
        'id',
        'orderNumber',
        'placedAt',
        'paymentMethod',
        'paymentStatus',
        'fulfilmentStatus',
        'currency',
        'items',
        'totals',
        'contact',
        'shippingAddress',
        'customerNote',
      ].sort(),
    );
  });
  it('preserves initial UNPAID/PENDING on placement replay after live statuses change', () => {
    const replay = placementReceipt(order, 'fake-throwaway-order-response-secret-000000');
    expect(replay.paymentStatus).toBe('UNPAID');
    expect(replay.fulfilmentStatus).toBe('PENDING');
    expect(replay.confirmationToken).toHaveLength(43);
    expect(replay.items).toEqual(orderResponse(order).items);
  });
});

describe('strict order input schemas', () => {
  it('defaults page size to 20 and caps it at 50', () => {
    expect(orderListQuery.parse({}).limit).toBe(20);
    expect(orderListQuery.parse({ limit: '50' }).limit).toBe(50);
    for (const limit of [0, 51, 'bad', 1.5])
      expect(orderListQuery.safeParse({ limit }).success).toBe(false);
  });
  it('rejects client identity and payment actions and unknown status values', () => {
    expect(orderListQuery.safeParse({ customerId: id }).success).toBe(false);
    expect(staffOrderListQuery.safeParse({ storeId: id }).success).toBe(false);
    for (const body of [
      { status: 'PAID' },
      { status: 'CANCELLED', note: 'a'.repeat(501) },
      { status: 'PROCESSING', paymentStatus: 'PAID' },
    ])
      expect(fulfilmentBody.safeParse(body).success).toBe(false);
    expect(fulfilmentBody.parse({ status: 'CANCELLED', note: ' a note ' })).toEqual({
      status: 'CANCELLED',
      note: 'a note',
    });
  });
});
