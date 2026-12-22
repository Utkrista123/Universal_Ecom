import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/build/**',
      '**/.next/**',
      '**/.next-store-a/**',
      '**/.next-store-b/**',
      '**/coverage/**',
      '**/.turbo/**',
      'apps/api/src/generated/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      'no-unused-vars': 'off',
    },
  },
  {
    files: ['**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrors: 'all',
          caughtErrorsIgnorePattern: '^_',
        },
      ],
      '@typescript-eslint/consistent-type-imports': 'warn',
    },
  },
  {
    files: ['apps/api/src/**/*.{ts,tsx}', 'apps/api/test/**/*.{ts,tsx}'],
    rules: {
      // Nest uses runtime class imports to produce constructor injection metadata.
      '@typescript-eslint/consistent-type-imports': 'off',
    },
  },
  {
    files: ['apps/api/src/**/*.ts'],
    ignores: [
      'apps/api/src/infra/database/**',
      'apps/api/src/infra/database/staff-identity.repository.ts',
      'apps/api/src/modules/stores/store.repository.ts',
      'apps/api/src/seed/**',
      'apps/api/src/generated/**',
      'apps/api/test/**',
      'apps/api/scripts/**',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/generated/prisma', '**/generated/prisma/**'],
              allowTypeImports: true,
              message:
                'Use type and enum exports from src/infra/database/db-types. The generated client is infra-only.',
            },
            {
              group: ['**/prisma.service', '**/prisma.service.*'],
              importNames: ['PrismaService'],
              allowTypeImports: true,
              message:
                'Use TenantDbService (src/infra/database/tenant-db.service). Global platform administration uses StoreAdminGlobalService; staff identity access uses StaffIdentityRepository. Raw PrismaService stays in database infrastructure, the store resolver, seed and tests.',
            },
          ],
        },
      ],
      'no-restricted-properties': [
        'error',
        ...[
          '$queryRaw',
          '$queryRawUnsafe',
          '$executeRaw',
          '$executeRawUnsafe',
          '$runCommandRaw',
        ].map((property) => ({
          property,
          message: 'Raw SQL is not allowed outside infra/database. Use the tenant-scoped client.',
        })),
      ],
    },
  },
);
