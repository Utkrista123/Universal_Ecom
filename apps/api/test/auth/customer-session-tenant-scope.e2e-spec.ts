import { describe, expect, it } from 'vitest';
import { scopeOperationArguments } from '../../src/infra/database/scoped-client.js';

const storeId = '0193d5e0-6c48-7c22-84a1-923100000002';

describe('customer session tenant scope', () => {
  it('adds store ID to CustomerSession unique reads', () => {
    const scoped = scopeOperationArguments(
      'CustomerSession',
      'findUnique',
      { where: { id: 'session-from-another-store' } },
      storeId,
    );

    expect(scoped).toEqual({
      where: { id: 'session-from-another-store', storeId },
    });
  });
});
