import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

describe('test-only module boundary', () => {
  it('keeps test support out of AppModule imports', async () => {
    const appModuleSource = await readFile(
      new URL('../../src/app.module.ts', import.meta.url),
      'utf8',
    );

    expect(appModuleSource).not.toMatch(/test\/support|TestSupportModule/);
  });
});
