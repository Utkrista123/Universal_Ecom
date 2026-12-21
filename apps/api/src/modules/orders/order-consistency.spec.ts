import { it, expect } from 'vitest';
import { assertOrderConsistency } from './order-consistency.js';
const lines = [
  { lineTotalAmount: 10, taxAmount: 1 },
  { lineTotalAmount: 20, taxAmount: 2 },
];
it('reconciles pre-tax amounts separately from taxes', () => {
  expect(() => assertOrderConsistency(lines, { subtotal: 30, tax: 3 })).not.toThrow();
  expect(() => assertOrderConsistency(lines, { subtotal: 33, tax: 3 })).toThrow();
  expect(() => assertOrderConsistency(lines, { subtotal: 30, tax: 0 })).toThrow();
});
