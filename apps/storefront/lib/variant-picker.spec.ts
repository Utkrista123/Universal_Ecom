import { describe, expect, it } from 'vitest';
import { matchingVariant, valueIsAvailable } from './variant-picker';

const variants = [
  { id: 'legacy', optionValueIds: [], inStock: true },
  { id: 'red-large', optionValueIds: ['red', 'large'], inStock: true },
  { id: 'blue-large', optionValueIds: ['blue', 'large'], inStock: false },
];

describe('variant picker selection', () => {
  it('matches option variants and preserves legacy variants', () => {
    expect(matchingVariant(variants, ['red', 'large'])?.id).toBe('red-large');
    expect(matchingVariant(variants, [])?.id).toBe('legacy');
  });

  it('disables missing and sold-out combinations', () => {
    expect(valueIsAvailable(variants, ['large'], 'red')).toBe(true);
    expect(valueIsAvailable(variants, ['large'], 'blue')).toBe(false);
    expect(valueIsAvailable(variants, ['small'], 'red')).toBe(false);
  });
});
