import { randomUUID } from 'node:crypto';
import type { PrismaService } from '../../src/infra/database/prisma.service.js';

// Database-only fixture. HTTP placement is independently covered by the 8c suite.
export async function createOrderFixture(
  prisma: PrismaService,
  storeId: string,
  customerId: string | null = null,
  lines: readonly { variantId: string | null; quantity: number }[] = [
    { variantId: null, quantity: 3 },
  ],
) {
  const now = new Date();
  const cart = await prisma.cart.create({
    data: {
      storeId,
      customerId,
      currency: 'NPR',
      tokenHash: randomUUID(),
      status: 'CONVERTED',
      convertedAt: now,
      expiresAt: new Date(Date.now() + 86400000),
    },
  });
  const counter = await prisma.orderCounter.update({
    where: { storeId },
    data: { lastNumber: { increment: 1 } },
  });
  const subtotalAmount = lines.reduce((sum, l) => sum + l.quantity * 1000, 0);
  const order = await prisma.order.create({
    data: {
      storeId,
      customerId,
      cartId: cart.id,
      orderNumber: counter.lastNumber,
      contactName: 'Order Fixture',
      contactEmail: 'order@example.test',
      contactPhone: '9800000000',
      shippingAddressLine1: '1 Test Street',
      shippingCity: 'Kathmandu',
      shippingCountryCode: 'NP',
      currency: 'NPR',
      subtotalAmount,
      shippingAmount: 500,
      totalAmount: subtotalAmount + 500,
    },
  });
  await prisma.orderItem.createMany({
    data: lines.map((line) => ({
      storeId,
      orderId: order.id,
      ...line,
      productTitle: 'Copied product',
      variantTitle: 'Copied variant',
      sku: 'COPIED-SKU',
      imageUrl: 'https://example.test/copied.png',
      unitPriceAmount: 1000,
      lineTotalAmount: line.quantity * 1000,
    })),
  });
  await prisma.orderEvent.create({
    data: {
      storeId,
      orderId: order.id,
      type: 'PLACED',
      toFulfilmentStatus: 'PENDING',
      actorType: 'CUSTOMER',
      actorId: customerId,
    },
  });
  return order;
}
