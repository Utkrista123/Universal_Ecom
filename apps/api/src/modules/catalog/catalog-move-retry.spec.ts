import { describe, expect, it } from 'vitest';
import {
  isRetryableCategoryMoveError,
  MAX_CATEGORY_MOVE_ATTEMPTS,
  shouldRetryCategoryMove,
} from './catalog-move-retry.js';

describe('category move retry check', () => {
  it('recognizes Prisma serialization conflicts', () => {
    expect(shouldRetryCategoryMove({ code: 'P2034' }, 0)).toBe(true);
  });

  it('recognizes structured driver adapter transaction write conflicts', () => {
    expect(
      shouldRetryCategoryMove(
        { name: 'DriverAdapterError', cause: { kind: 'TransactionWriteConflict' } },
        0,
      ),
    ).toBe(true);
  });

  it('does not retry unrelated errors or matching stack text', () => {
    expect(shouldRetryCategoryMove(new Error('TransactionWriteConflict'), 0)).toBe(false);
    expect(shouldRetryCategoryMove({ code: 'P2002' }, 0)).toBe(false);
    expect(
      shouldRetryCategoryMove({ name: 'DriverAdapterError', cause: { kind: 'Other' } }, 0),
    ).toBe(false);
  });

  it('does not retry after the third attempt', () => {
    expect(MAX_CATEGORY_MOVE_ATTEMPTS).toBe(3);
    expect(shouldRetryCategoryMove({ code: 'P2034' }, 2)).toBe(false);
    expect(
      shouldRetryCategoryMove(
        { name: 'DriverAdapterError', cause: { kind: 'TransactionWriteConflict' } },
        2,
      ),
    ).toBe(false);
  });

  it('keeps retryable errors identifiable when retries are exhausted', () => {
    expect(isRetryableCategoryMoveError({ code: 'P2034' })).toBe(true);
    expect(
      isRetryableCategoryMoveError({
        name: 'DriverAdapterError',
        cause: { kind: 'TransactionWriteConflict' },
      }),
    ).toBe(true);
  });
});
