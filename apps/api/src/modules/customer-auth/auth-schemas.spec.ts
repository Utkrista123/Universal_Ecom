import { describe, expect, it } from 'vitest';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants.js';
import { CustomerAuthController } from './customer-auth.controller.js';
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
  const validRegistration = {
    email: 'user@example.test',
    password: 'Good-Passphrase-932!',
    name: 'Valid Name',
  };

  it('rejects registration bodies missing name, email or password', () => {
    const { name: _name, ...withoutName } = validRegistration;
    const { email: _email, ...withoutEmail } = validRegistration;
    const { password: _password, ...withoutPassword } = validRegistration;

    expect(registrationSchema.safeParse(withoutName).success).toBe(false);
    expect(registrationSchema.safeParse(withoutEmail).success).toBe(false);
    expect(registrationSchema.safeParse(withoutPassword).success).toBe(false);
  });

  it.each([
    ['null', { name: null }],
    ['empty', { name: '' }],
    ['whitespace-only', { name: '   ' }],
    ['101 characters', { name: 'N'.repeat(101) }],
  ])('rejects a %s registration name', (_case, fields) => {
    expect(registrationSchema.safeParse({ ...validRegistration, ...fields }).success).toBe(false);
  });

  it('accepts 100-character names and trims names with inner spaces', () => {
    expect(
      registrationSchema.safeParse({ ...validRegistration, name: 'N'.repeat(100) }).success,
    ).toBe(true);
    expect(registrationSchema.parse({ ...validRegistration, name: '  First  Last  ' }).name).toBe(
      'First  Last',
    );
  });

  it.each([
    ['null', { email: null }],
    ['empty', { email: '' }],
  ])('rejects a %s registration email', (_case, fields) => {
    expect(registrationSchema.safeParse({ ...validRegistration, ...fields }).success).toBe(false);
  });

  it.each([
    ['null', { password: null }],
    ['empty', { password: '' }],
  ])('rejects a %s registration password', (_case, fields) => {
    expect(registrationSchema.safeParse({ ...validRegistration, ...fields }).success).toBe(false);
  });

  it('allows an omitted or null phone and rejects a malformed phone', () => {
    expect(registrationSchema.safeParse(validRegistration).success).toBe(true);
    expect(registrationSchema.safeParse({ ...validRegistration, phone: null }).success).toBe(false);
    expect(registrationSchema.safeParse({ ...validRegistration, phone: '123-abc' }).success).toBe(
      false,
    );
  });

  it('uses the exported registration schema as the register body schema', () => {
    const routeArguments = Reflect.getMetadata(
      ROUTE_ARGS_METADATA,
      CustomerAuthController,
      'register',
    ) as Record<string, { schema?: unknown }>;

    expect(
      Object.values(routeArguments).some((argument) => argument.schema === registrationSchema),
    ).toBe(true);
  });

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
    expect(refreshSchema.safeParse({ refreshToken: 'not-valid' }).success).toBe(true);
    expect(refreshSchema.safeParse({ refreshToken: 'x'.repeat(512) }).success).toBe(true);
    expect(refreshSchema.safeParse({ refreshToken: '' }).success).toBe(false);
    expect(refreshSchema.safeParse({ refreshToken: 'x'.repeat(513) }).success).toBe(false);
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
