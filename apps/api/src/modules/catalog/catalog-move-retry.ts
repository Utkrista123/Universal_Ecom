const MAX_CATEGORY_MOVE_ATTEMPTS = 3;

export function isRetryableCategoryMoveError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  if ('code' in error && error.code === 'P2034') return true;
  return (
    'name' in error &&
    error.name === 'DriverAdapterError' &&
    'cause' in error &&
    typeof error.cause === 'object' &&
    error.cause !== null &&
    'kind' in error.cause &&
    error.cause.kind === 'TransactionWriteConflict'
  );
}

export function shouldRetryCategoryMove(error: unknown, attempt: number): boolean {
  return attempt < MAX_CATEGORY_MOVE_ATTEMPTS - 1 && isRetryableCategoryMoveError(error);
}

export { MAX_CATEGORY_MOVE_ATTEMPTS };
