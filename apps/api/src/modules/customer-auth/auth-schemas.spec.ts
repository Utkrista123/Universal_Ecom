import { describe, expect, it } from 'vitest';
import {
  emailSchema,
  loginSchema,
  nameSchema,
  phoneSchema,
  refreshSchema,
  registrationSchema,
  profilePatchSchema,
} from './auth-schemas.js';

describe('customer auth schemas', () => {
  it('normalizes email casing and padding', () => {
    expect(emailSchema.parse('  USER@Example.Test ')).toBe('user@example.test');
  });
  it.each(['storeId', 'store_id', 'role', 'status'])(
    'rejects unknown registration field %s',
    (key) => {
      expect(
        registrationSchema.safeParse({
          email: 'a@example.test',
          password: 'Good-Passphrase-932!',
          name: 'A',
          [key]: 'x',
        }).success,
      ).toBe(false);
    },
  );
  it.each(['short', 'user@example.test', 'password1234'])(
    'rejects disallowed password %s',
    (password) => {
      expect(
        registrationSchema.safeParse({ email: 'user@example.test', password, name: 'A' }).success,
      ).toBe(false);
    },
  );
  it('validates names, phone and refresh tokens', () => {
    expect(nameSchema.safeParse('Bad\nName').success).toBe(false);
    expect(phoneSchema.safeParse('+1 (555) 123-4567').success).toBe(true);
    expect(phoneSchema.safeParse('123-abc').success).toBe(false);
    expect(refreshSchema.safeParse({ refreshToken: 'not-valid' }).success).toBe(false);
    expect(
      loginSchema.safeParse({ email: 'A@EXAMPLE.TEST', password: 'x', extra: true }).success,
    ).toBe(false);
  });

  it('accepts only profile name and phone changes and requires at least one', () => {
    expect(profilePatchSchema.safeParse({ name: 'New Name' }).success).toBe(true);
    expect(profilePatchSchema.safeParse({ phone: null }).success).toBe(true);
    expect(profilePatchSchema.safeParse({}).success).toBe(false);
    expect(profilePatchSchema.safeParse({ email: 'forbidden@example.test' }).success).toBe(false);
    expect(profilePatchSchema.safeParse({ password: 'forbidden' }).success).toBe(false);
    expect(profilePatchSchema.safeParse({ status: 'DISABLED' }).success).toBe(false);
  });
});
