import { describe, expect, it } from 'vitest';
import { assertTestDatabaseUrl } from './database-url-guard.js';

describe('assertTestDatabaseUrl', () => {
  it('accepts a PostgreSQL URL whose database name ends in _test', () => {
    const url = 'postgresql://test-user:fake-password@localhost:5432/commerce_test';

    expect(assertTestDatabaseUrl(url)).toBe(url);
  });

  it('refuses to run when TEST_DATABASE_URL is missing', () => {
    expect(() => assertTestDatabaseUrl(undefined)).toThrow(
      'TEST_DATABASE_URL is required before end-to-end tests can start.',
    );
  });

  it('refuses a database name that does not end in _test without echoing the URL', () => {
    const url = 'postgresql://user:secret@localhost:5432/commerce';
    let message = '';
    try {
      assertTestDatabaseUrl(url);
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }

    expect(message).toMatch(/database name must end in _test/);
    expect(message).not.toContain('secret');
  });
});
