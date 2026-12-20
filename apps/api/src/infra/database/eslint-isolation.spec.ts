import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';
import { resolve } from 'node:path';

const repositoryRoot = resolve(process.cwd(), '../..');
const eslint = new ESLint({ cwd: repositoryRoot });

async function lint(filePath: string, code: string) {
  return eslint.lintText(code, { filePath: resolve(repositoryRoot, filePath) });
}

function hasRule(results: Awaited<ReturnType<typeof lint>>, ruleId: string): boolean {
  return results.some((result) => result.messages.some((message) => message.ruleId === ruleId));
}

describe('API database access lint rules', () => {
  it('blocks PrismaService and runtime generated-client imports in feature source', async () => {
    const rawService = await lint(
      'apps/api/src/modules/example/unsafe-service.ts',
      "import { PrismaService } from '../../infra/database/prisma.service.js';\nexport const client = PrismaService;",
    );
    const generatedClient = await lint(
      'apps/api/src/modules/example/unsafe-client.ts',
      "import { PrismaClient } from '../../generated/prisma/client.js';\nexport const client = PrismaClient;",
    );

    expect(hasRule(rawService, 'no-restricted-imports')).toBe(true);
    expect(hasRule(generatedClient, 'no-restricted-imports')).toBe(true);
  });

  it('blocks raw query members in feature source', async () => {
    const results = await lint(
      'apps/api/src/modules/example/unsafe-query.ts',
      'declare const client: { $queryRaw: unknown };\nvoid client.$queryRaw;',
    );

    expect(hasRule(results, 'no-restricted-properties')).toBe(true);
  });

  it('allows type-only generated imports and the named raw-client exceptions', async () => {
    const typeOnly = await lint(
      'apps/api/src/modules/example/types.ts',
      "import type { PrismaClient } from '../../generated/prisma/client.js';\nexport type Client = PrismaClient;",
    );
    const allowedPaths = [
      'apps/api/src/seed/seed-helper.ts',
      'apps/api/src/infra/database/db-helper.ts',
      'apps/api/src/infra/database/staff-identity.repository.ts',
      'apps/api/src/infra/database/store-admin-global.service.ts',
      'apps/api/src/modules/stores/store.repository.ts',
    ];
    const allowedResults = await Promise.all(
      allowedPaths.map((filePath) =>
        lint(
          filePath,
          "import { PrismaService } from '../../infra/database/prisma.service.js';\nexport const client = PrismaService;",
        ),
      ),
    );

    expect(hasRule(typeOnly, 'no-restricted-imports')).toBe(false);
    expect(allowedResults.every((results) => !hasRule(results, 'no-restricted-imports'))).toBe(
      true,
    );
  });
});
