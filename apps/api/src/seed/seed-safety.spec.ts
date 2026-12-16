import { describe, expect, it } from 'vitest';
import { assertDemoSeedEnvironment } from './seed-safety.js';

describe('demo seed safety guard', () => {
  it.each(['development', 'test'])('allows local PostgreSQL in %s', (nodeEnvironment) => {
    expect(() =>
      assertDemoSeedEnvironment(
        nodeEnvironment,
        'postgresql://user:password@localhost:5433/commerce',
      ),
    ).not.toThrow();
    expect(() =>
      assertDemoSeedEnvironment(
        nodeEnvironment,
        'postgresql://user:password@127.0.0.1:5433/commerce',
      ),
    ).not.toThrow();
  });

  it('rejects environments other than development and test', () => {
    expect(() =>
      assertDemoSeedEnvironment('production', 'postgresql://user:password@localhost/commerce'),
    ).toThrow('NODE_ENV is development or test');
  });

  it('rejects a missing database URL', () => {
    expect(() => assertDemoSeedEnvironment('development', undefined)).toThrow(
      'Demo seed requires DATABASE_URL to be configured.',
    );
  });

  it.each([
    'postgresql://user:password@database.internal/commerce',
    'not a database URL',
    'mysql://user:password@localhost/commerce',
  ])('rejects non-local or malformed database URL %s', (databaseUrl) => {
    expect(() => assertDemoSeedEnvironment('development', databaseUrl)).toThrow();
  });

  it('never includes the connection string in safety errors', () => {
    const databaseUrl = 'postgresql://secret-user:secret-password@database.internal/commerce';

    expect(() => assertDemoSeedEnvironment('development', databaseUrl)).toThrow(
      `Demo seed is allowed only when DATABASE_URL uses localhost or 127.0.0.1.`,
    );
  });
});
