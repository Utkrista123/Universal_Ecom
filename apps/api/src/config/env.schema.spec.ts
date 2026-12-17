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
    REFRESH_TOKEN_PEPPER: `${marker}c`,
    SMTP_HOST: 'localhost',
    SMTP_PORT: '1025',
    EMAIL_FROM: 'no-reply@example.test',
  };
}

describe('environment auth-secret rules', () => {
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

  it('requires 32-character distinct non-placeholder secrets in production', () => {
    expect(() => validateEnvironment(environment('production', 31))).toThrow(/at least 32/);
    expect(() => validateEnvironment(environment('production', 32))).not.toThrow();
  });

  it('keeps production change-me and distinct-secret checks', () => {
    const config = environment('production', 32);
    config.JWT_ACCESS_SECRET_CUSTOMER = 'change-me-' + 'x'.repeat(24);
    expect(() => validateEnvironment(config)).toThrow(/must be changed in production/);
    const same = environment('production', 32);
    same.JWT_ACCESS_SECRET_STAFF = same.JWT_ACCESS_SECRET_CUSTOMER;
    expect(() => validateEnvironment(same)).toThrow(/must be unique in production/);
  });
});
