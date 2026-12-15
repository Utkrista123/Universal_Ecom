import { describe, expect, it } from 'vitest';
import { areDocsEnabled } from './openapi.js';

describe('areDocsEnabled', () => {
  it('enables docs outside production', () => {
    expect(areDocsEnabled('development', false)).toBe(true);
    expect(areDocsEnabled('test', false)).toBe(true);
  });

  it('requires DOCS_ENABLED in production', () => {
    expect(areDocsEnabled('production', false)).toBe(false);
    expect(areDocsEnabled('production', true)).toBe(true);
  });
});
