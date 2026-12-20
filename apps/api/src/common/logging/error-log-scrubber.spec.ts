import { describe, expect, it } from 'vitest';
import { formatErrorForLog, scrubCredentialText, scrubErrorForLog } from './error-log-scrubber.js';

describe('error log credential scrubbing', () => {
  it('masks credential-shaped assignments in error messages and stacks', () => {
    const error = new Error('lookup failed password=hunter2 and password=secret');
    error.stack = 'Error: password=hunter2\n at run (authorization: Bearer abc.def.ghi)';

    const safeError = scrubErrorForLog(error);
    if (!('message' in safeError)) throw new Error('Expected a regular error summary.');
    expect(safeError.message).toBe('lookup failed password=[REDACTED] and password=[REDACTED]');
    expect(safeError.stack).toBe('Error: password=[REDACTED]\n at run (authorization: [REDACTED])');
    expect(safeError.message).not.toContain('hunter2');
    expect(safeError.message).not.toContain('password=secret');
    expect(scrubCredentialText('{"refreshToken":"r-secret"}')).toBe('{"refreshToken":[REDACTED]}');
  });

  it('masks credentials in database URLs', () => {
    expect(
      scrubCredentialText('connect postgresql://dbuser:p%40ss@db.local:5432/shop failed'),
    ).toBe('connect postgresql://dbuser:[REDACTED]@db.local:5432/shop failed');
  });

  it('omits Prisma error messages and records class, code, and model only', () => {
    const error = new Error('Unique constraint failed password=hunter2') as Error & {
      code: string;
      meta: { modelName: string };
    };
    error.name = 'PrismaClientKnownRequestError';
    error.code = 'P2002';
    error.meta = { modelName: 'Customer' };

    const safeError = scrubErrorForLog(error);
    if (!('prismaCode' in safeError)) throw new Error('Expected a Prisma error summary.');
    expect(safeError).toEqual({
      name: 'PrismaClientKnownRequestError',
      type: 'PrismaClientKnownRequestError',
      prismaCode: 'P2002',
      model: 'Customer',
    });
    expect(JSON.stringify(safeError)).not.toContain('password=hunter2');
    expect(formatErrorForLog(error)).toBe(
      'PrismaClientKnownRequestError code=P2002 model=Customer',
    );
  });
});
