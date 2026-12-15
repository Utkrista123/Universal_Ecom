import { describe, expect, it } from 'vitest';
import { strictObject, trimmedString } from './schema.js';
import { validationDetails } from './validation-details.js';

describe('request validation schemas', () => {
  const schema = strictObject({ title: trimmedString(5) });

  it('rejects unknown fields', () => {
    const result = schema.safeParse({ title: 'valid', unexpected: 'value' });

    expect(result.success).toBe(false);
  });

  it('trims strings and reports validation paths and messages', () => {
    const valid = schema.safeParse({ title: '  ok  ' });
    const invalid = schema.safeParse({ title: 'too long' });

    expect(valid.success && valid.data.title).toBe('ok');
    expect(invalid.success).toBe(false);
    if (!invalid.success) {
      expect(validationDetails(invalid.error.issues)).toEqual([
        expect.objectContaining({ path: 'title', message: expect.any(String) }),
      ]);
    }
  });
});
