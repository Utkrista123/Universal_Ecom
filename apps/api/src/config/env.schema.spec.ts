import { describe, expect, it } from 'vitest';
import { validateEnvironment } from './env.schema.js';

function environment(nodeEnv: 'development' | 'test' | 'production', secretLength: number) {
  const marker = 's'.repeat(secretLength - 1);
  return {
    NODE_ENV: nodeEnv,
    API_BASE_URL: 'http://localhost:4000',
    STOREFRONT_URL: 'http://localhost:3000',
    ADMIN_URL: 'http://localhost:3001',
    DATABASE_URL: 'postgresql://app:app@localhost:5433/commerce',
    REDIS_URL: 'redis://localhost:6379',
    JWT_ACCESS_SECRET_CUSTOMER: `${marker}a`,
    JWT_ACCESS_SECRET_STAFF: `${marker}b`,
    ORDER_CONFIRMATION_SECRET: 'fake-throwaway-test-order-confirmation-000000',
    REFRESH_TOKEN_PEPPER: `${marker}c`,
    SMTP_HOST: 'localhost',
    SMTP_PORT: '1025',
    EMAIL_FROM: 'no-reply@example.test',
  };
}

describe('environment auth-secret rules', () => {
  it('uses the customer auth setting defaults', () => {
    const parsed = validateEnvironment(environment('test', 16));
    expect(parsed).toMatchObject({
      LOGIN_MAX_FAILED_ATTEMPTS: 10,
      LOGIN_LOCK_MINUTES: 15,
      AUTH_RATE_LIMIT_MAX: 10,
      AUTH_RATE_LIMIT_TTL_SECONDS: 60,
      STAFF_AUTH_RATE_LIMIT_MAX: 5,
      STAFF_AUTH_RATE_LIMIT_TTL_SECONDS: 60,
      STAFF_LOGIN_MAX_FAILED_ATTEMPTS: 5,
      STAFF_LOGIN_LOCK_MINUTES: 1,
    });
  });

  it.each([
    'LOGIN_MAX_FAILED_ATTEMPTS',
    'LOGIN_LOCK_MINUTES',
    'AUTH_RATE_LIMIT_MAX',
    'AUTH_RATE_LIMIT_TTL_SECONDS',
    'STAFF_AUTH_RATE_LIMIT_MAX',
    'STAFF_AUTH_RATE_LIMIT_TTL_SECONDS',
    'STAFF_LOGIN_MAX_FAILED_ATTEMPTS',
    'STAFF_LOGIN_LOCK_MINUTES',
  ] as const)('rejects a non-positive %s', (name) => {
    expect(() => validateEnvironment({ ...environment('test', 16), [name]: '0' })).toThrow(name);
  });

  it('accepts 16-character secrets in development and test', () => {
    expect(() => validateEnvironment(environment('development', 16))).not.toThrow();
    expect(() => validateEnvironment(environment('test', 16))).not.toThrow();
  });

  it.each(['development', 'test'] as const)(
    'rejects secrets below 16 characters in %s',
    (nodeEnv) => {
      expect(() => validateEnvironment(environment(nodeEnv, 15))).toThrow(
        /JWT_ACCESS_SECRET_CUSTOMER/,
      );
    },
  );

  it('requires 32-character distinct secrets in production and reports names only', () => {
    const shortSecrets = environment('production', 31);
    let errorText = '';
    try {
      validateEnvironment(shortSecrets);
    } catch (error) {
      errorText = (error as Error).message;
    }
    expect(errorText).toContain('JWT_ACCESS_SECRET_CUSTOMER');
    expect(errorText).toContain('JWT_ACCESS_SECRET_STAFF');
    expect(errorText).toContain('REFRESH_TOKEN_PEPPER');
    expect(errorText).not.toContain(shortSecrets.JWT_ACCESS_SECRET_CUSTOMER);
    expect(errorText).not.toContain(shortSecrets.JWT_ACCESS_SECRET_STAFF);
    expect(errorText).not.toContain(shortSecrets.REFRESH_TOKEN_PEPPER);

    expect(() => validateEnvironment(environment('production', 32))).not.toThrow();
  });

  it('reports the changed secret name and duplicated secret names without values', () => {
    const changed = environment('production', 32);
    changed.JWT_ACCESS_SECRET_CUSTOMER = 'change-me-' + 'x'.repeat(24);
    let changedError = '';
    try {
      validateEnvironment(changed);
    } catch (error) {
      changedError = (error as Error).message;
    }
    expect(changedError).toContain('JWT_ACCESS_SECRET_CUSTOMER');
    expect(changedError).not.toContain(changed.JWT_ACCESS_SECRET_CUSTOMER);

    const duplicated = environment('production', 32);
    duplicated.JWT_ACCESS_SECRET_STAFF = duplicated.JWT_ACCESS_SECRET_CUSTOMER;
    let duplicateError = '';
    try {
      validateEnvironment(duplicated);
    } catch (error) {
      duplicateError = (error as Error).message;
    }
    expect(duplicateError).toContain('JWT_ACCESS_SECRET_CUSTOMER');
    expect(duplicateError).toContain('JWT_ACCESS_SECRET_STAFF');
    expect(duplicateError).not.toContain(duplicated.JWT_ACCESS_SECRET_CUSTOMER);
    expect(duplicateError).not.toContain(duplicated.REFRESH_TOKEN_PEPPER);
  });
});
