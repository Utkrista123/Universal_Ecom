import 'reflect-metadata';
import { resolve } from 'node:path';
import process from 'node:process';
import { config as loadEnv } from 'dotenv';
import { assertTestDatabaseUrl } from './support/database-url-guard.js';

loadEnv({ path: resolve(process.cwd(), '../../.env'), quiet: true });

process.env.NODE_ENV = 'test';
process.env.ORDER_CONFIRMATION_SECRET = 'fake-throwaway-test-order-confirmation-000000';
process.env.LOG_LEVEL = 'error';
process.env.RATE_LIMIT_MAX = '1000000';
process.env.AUTH_RATE_LIMIT_MAX = '1000000';
process.env.TEST_DATABASE_URL = assertTestDatabaseUrl(process.env.TEST_DATABASE_URL);
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;

const dummyEnvironment: Record<string, string> = {
  API_BASE_URL: 'http://localhost:4000',
  STOREFRONT_URL: 'http://localhost:3000',
  ADMIN_URL: 'http://localhost:3001',
  REDIS_URL: 'redis://localhost:6379',
  JWT_ACCESS_SECRET_CUSTOMER: 'e2e-customer-secret-00000000000000000000',
  JWT_ACCESS_SECRET_STAFF: 'e2e-staff-secret-000000000000000000000',
  REFRESH_TOKEN_PEPPER: 'e2e-refresh-pepper-000000000000000000000',
  AUTH_RATE_LIMIT_MAX: '1000000',
  SMTP_HOST: 'localhost',
  SMTP_PORT: '1025',
  EMAIL_FROM: 'e2e@example.test',
};

for (const [name, value] of Object.entries(dummyEnvironment)) {
  process.env[name] ||= value;
}
