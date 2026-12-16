export class SeedSafetyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SeedSafetyError';
  }
}

export function assertDemoSeedEnvironment(
  nodeEnvironment: string | undefined,
  databaseUrl: string | undefined,
) {
  if (nodeEnvironment !== 'development' && nodeEnvironment !== 'test') {
    throw new SeedSafetyError('Demo seed is allowed only when NODE_ENV is development or test.');
  }

  if (!databaseUrl) {
    throw new SeedSafetyError('Demo seed requires DATABASE_URL to be configured.');
  }

  let hostname: string;
  try {
    const parsedUrl = new URL(databaseUrl);
    if (parsedUrl.protocol !== 'postgres:' && parsedUrl.protocol !== 'postgresql:') {
      throw new Error('unsupported protocol');
    }
    hostname = parsedUrl.hostname;
  } catch {
    throw new SeedSafetyError('Demo seed requires a valid local PostgreSQL DATABASE_URL.');
  }

  if (hostname !== 'localhost' && hostname !== '127.0.0.1') {
    throw new SeedSafetyError(
      'Demo seed is allowed only when DATABASE_URL uses localhost or 127.0.0.1.',
    );
  }
}
