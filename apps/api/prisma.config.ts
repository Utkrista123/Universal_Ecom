import { config as loadEnv } from 'dotenv';
import { defineConfig } from 'prisma/config';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const configDirectory = dirname(fileURLToPath(import.meta.url));
loadEnv({ path: resolve(configDirectory, '../../.env'), override: false });

const isTestTarget = process.env.PRISMA_TARGET === 'test';
const databaseUrl = isTestTarget ? process.env.TEST_DATABASE_URL : process.env.DATABASE_URL;
const isGenerateCommand = process.argv.includes('generate');

if (isTestTarget && !databaseUrl) {
  throw new Error('TEST_DATABASE_URL is required when PRISMA_TARGET=test.');
}

if (!isTestTarget && !databaseUrl && !isGenerateCommand) {
  throw new Error('DATABASE_URL is required for Prisma commands that access the database.');
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: databaseUrl ? { url: databaseUrl } : undefined,
});
