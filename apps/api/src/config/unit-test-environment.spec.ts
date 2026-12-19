import { describe, expect, it } from 'vitest';
import { validateEnvironment } from './env.schema.js';
import { unitTestEnvironment } from '../../test/setup-unit.js';

describe('unit test environment', () => {
  it('satisfies the application environment schema', () => {
    expect(() => validateEnvironment(unitTestEnvironment)).not.toThrow();
  });
});
