import { describe, expect, it } from 'vitest';
import { assertPasswordAllowed, passwordSchema } from './password-policy.js';

describe('password policy', () => {
  it.each([
    ['9 characters', '123456789', false],
    ['10 characters', '1234567890', true],
    ['128 characters', 'x'.repeat(128), true],
    ['129 characters', 'x'.repeat(129), false],
    ['a null character', 'valid\0password', false],
    ['unicode characters', 'pässwörd-密碼', true],
  ])('validates %s', (_caseName, password, accepted) => {
    expect(passwordSchema.safeParse(password).success).toBe(accepted);
  });

  it('rejects a password equal to the account email regardless of case', () => {
    expect(() =>
      assertPasswordAllowed('Owner@example.test', { email: 'owner@EXAMPLE.test' }),
    ).toThrow(/must not equal the email/);
  });

  it('rejects a common password from the local blocklist', () => {
    expect(() => assertPasswordAllowed('password123')).toThrow(/not allowed/);
  });
});
