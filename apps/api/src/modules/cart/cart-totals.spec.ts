import { describe, it, expect } from 'vitest';
import { calculateCartTotals, MAX_TOTAL } from './cart-totals.js';
describe('cart totals', () => {
  const settings = { flatShippingAmount: 15000, freeShippingThreshold: 500000 };
  it('charges nothing for an empty cart', () => {
    expect(calculateCartTotals([], settings)).toEqual({
      subtotal: 0,
      shipping: 0,
      tax: 0,
      total: 0,
      exceedsMaxTotal: false,
    });
  });
  it.each([
    [249999, 15000],
    [250000, 0],
    [250001, 0],
  ])('prices two units at %i paisa', (price, shipping) => {
    expect(calculateCartTotals([{ unitPriceAmount: price, quantity: 2 }], settings)).toEqual({
      subtotal: price * 2,
      shipping,
      tax: 0,
      total: price * 2 + shipping,
      exceedsMaxTotal: false,
    });
  });
  it('includes shipping with no threshold and flags totals strictly above the cap', () => {
    for (const excess of [0, 1]) {
      const result = calculateCartTotals(
        [{ unitPriceAmount: MAX_TOTAL - 15000 + excess, quantity: 1 }],
        { ...settings, freeShippingThreshold: null },
      );
      expect(result).toMatchObject({
        total: MAX_TOTAL + excess,
        shipping: 15000,
        exceedsMaxTotal: excess > 0,
      });
    }
  });
  it('keeps large totals readable after repricing', () => {
    expect(
      calculateCartTotals([{ unitPriceAmount: 2147483647, quantity: 10 }], settings),
    ).toMatchObject({ total: 21474836470, exceedsMaxTotal: true });
  });
});
