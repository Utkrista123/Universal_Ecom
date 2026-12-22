import { it, expect } from 'vitest';
import { confirmationToken, verifyConfirmationToken } from './order-confirmation.js';
it('binds a deterministic confirmation to its secret, store and order', () => {
  const secret = 'fake-throwaway-test-confirmation-000000';
  const token = confirmationToken(secret, 'a', '1');
  expect(confirmationToken(secret, 'a', '1')).toBe(token);
  expect(verifyConfirmationToken(secret, 'a', '1', token)).toBe(true);
  expect(verifyConfirmationToken(secret, 'b', '1', token)).toBe(false);
  expect(verifyConfirmationToken(secret, 'a', '2', token)).toBe(false);
  expect(verifyConfirmationToken(secret + 'x', 'a', '1', token)).toBe(false);
  expect(verifyConfirmationToken(secret, 'a', '1', 'malformed')).toBe(false);
});
