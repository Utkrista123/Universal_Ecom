import type { OrderModel, OrderItemModel } from '../../infra/database/db-types.js';
import { money } from '../../common/money.js';
import { confirmationToken } from './order-confirmation.js';
import { receipt } from './checkout.schemas.js';
type Snapshot = OrderModel & { orderItems: OrderItemModel[] };
export function orderResponse(o: Snapshot) {
  const amount = (n: number) => money(n, o.currency);
  return {
    id: o.id,
    orderNumber: o.orderNumber,
    placedAt: o.placedAt.toISOString(),
    paymentMethod: o.paymentMethod,
    paymentStatus: o.paymentStatus,
    fulfilmentStatus: o.fulfilmentStatus,
    currency: o.currency,
    items: o.orderItems.map((i) => ({
      productTitle: i.productTitle,
      variantTitle: i.variantTitle,
      sku: i.sku,
      imageUrl: i.imageUrl,
      unitPrice: amount(i.unitPriceAmount),
      quantity: i.quantity,
      lineTotal: amount(i.lineTotalAmount),
    })),
    totals: {
      subtotal: amount(o.subtotalAmount),
      shipping: amount(o.shippingAmount),
      tax: amount(o.taxAmount),
      total: amount(o.totalAmount),
    },
    contact: { email: o.contactEmail, name: o.contactName, phone: o.contactPhone },
    shippingAddress: {
      line1: o.shippingAddressLine1,
      line2: o.shippingAddressLine2,
      city: o.shippingCity,
      district: o.shippingDistrict,
      province: o.shippingProvince,
      postalCode: o.shippingPostalCode,
      countryCode: o.shippingCountryCode,
    },
    customerNote: o.customerNote,
  };
}
export function placementReceipt(order: Snapshot, secret: string) {
  // Placement replays preserve the original statuses even after fulfilment progresses.
  return receipt.parse({
    ...orderResponse(order),
    paymentStatus: 'UNPAID',
    fulfilmentStatus: 'PENDING',
    confirmationToken: confirmationToken(secret, order.storeId, order.id),
  });
}
