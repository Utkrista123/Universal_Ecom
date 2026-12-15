export function assertTestDatabaseUrl(testDatabaseUrl: string | undefined): string {
  if (!testDatabaseUrl) {
    throw new Error('TEST_DATABASE_URL is required before end-to-end tests can start.');
  }

  let databaseName: string;
  try {
    const parsed = new URL(testDatabaseUrl);
    if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
      throw new Error('unsupported database protocol');
    }
    databaseName = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''));
  } catch {
    throw new Error(
      'TEST_DATABASE_URL must be a valid PostgreSQL URL with a database name ending in _test.',
    );
  }

  if (!databaseName.endsWith('_test')) {
    throw new Error(
      'Refusing to run end-to-end tests: TEST_DATABASE_URL database name must end in _test.',
    );
  }

  return testDatabaseUrl;
}
