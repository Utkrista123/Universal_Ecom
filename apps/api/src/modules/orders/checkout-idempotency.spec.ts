import { it, expect } from 'vitest';
import { requestHash } from './checkout-idempotency.js';
import { checkoutBody } from './checkout.schemas.js';
it('hashes normalized input independently of nested key order', () => {
  const body = checkoutBody.parse({
    contact: { name: ' Tester ', phone: '1234567', email: ' A@example.test ' },
    shippingAddress: { line1: 'Test', city: 'City', countryCode: 'np' },
    paymentMethod: 'CASH_ON_DELIVERY',
  });
  const hash = requestHash('a', body);
  expect(
    requestHash('a', {
      paymentMethod: 'CASH_ON_DELIVERY',
      shippingAddress: { countryCode: 'NP', city: 'City', line1: 'Test' },
      contact: { email: 'a@example.test', name: 'Tester', phone: '1234567' },
    }),
  ).toBe(hash);
  expect(requestHash('b', body)).not.toBe(hash);
  expect(requestHash('a', { ...body, customerNote: 'changed' })).not.toBe(hash);
});
