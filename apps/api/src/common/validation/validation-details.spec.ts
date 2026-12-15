import { describe, expect, it } from 'vitest';
import { validationDetails } from './validation-details.js';

describe('validationDetails', () => {
  it('reports each unrecognized key in a strict object issue path', () => {
    expect(
      validationDetails([
        {
          code: 'unrecognized_keys',
          keys: ['unexpected'],
          path: [],
          message: 'Unrecognized key: "unexpected"',
        },
      ]),
    ).toEqual([{ path: 'unexpected', message: 'Unrecognized key: "unexpected"' }]);
  });
});
