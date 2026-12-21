import process from 'node:process';

export const unitTestEnvironment: Record<string, string> = {
  NODE_ENV: 'test',
  DOCS_ENABLED: 'false',
  LOG_LEVEL: 'error',
  TRUST_PROXY: 'false',
  RATE_LIMIT_TTL_SECONDS: '60',
  RATE_LIMIT_MAX: '1000000',
  LOGIN_MAX_FAILED_ATTEMPTS: '1000',
  LOGIN_LOCK_MINUTES: '15',
  AUTH_RATE_LIMIT_MAX: '1000000',
  AUTH_RATE_LIMIT_TTL_SECONDS: '60',
  API_PORT: '4000',
  API_BASE_URL: 'http://127.0.0.1:4000',
  STOREFRONT_URL: 'http://127.0.0.1:3000',
  ADMIN_URL: 'http://127.0.0.1:3001',
  DATABASE_URL: 'postgresql://unit:unit@127.0.0.1:5433/commerce_unit_test',
  TEST_DATABASE_URL: 'postgresql://unit:unit@127.0.0.1:5433/commerce_unit_test',
  REDIS_URL: 'redis://127.0.0.1:6379',
  JWT_ACCESS_SECRET_CUSTOMER: 'unit-test-customer-secret-0123456789',
  JWT_ACCESS_SECRET_STAFF: 'unit-test-staff-secret-01234567890',
  ORDER_CONFIRMATION_SECRET: 'fake-throwaway-test-order-confirmation-000000',
  REFRESH_TOKEN_PEPPER: 'unit-test-refresh-pepper-01234567890',
  ACCESS_TOKEN_TTL_MINUTES: '15',
  REFRESH_TOKEN_TTL_DAYS: '30',
  SMTP_HOST: '127.0.0.1',
  SMTP_PORT: '1025',
  SMTP_USER: '',
  SMTP_PASSWORD: '',
  EMAIL_FROM: 'unit-test@example.invalid',
  STORAGE_DRIVER: '',
  STORAGE_LOCAL_PATH: '/tmp/universal-ecom-unit-media',
  S3_ENDPOINT: '',
  S3_ACCESS_KEY_ID: '',
  S3_SECRET_ACCESS_KEY: '',
  S3_BUCKET: '',
  MEDIA_PUBLIC_URL: '',
  KHALTI_SECRET_KEY: '',
  ESEWA_SECRET_KEY: '',
  PAYMENT_ENCRYPTION_KEY: '',
  SENTRY_DSN: '',
};

// Override shell and .env values so unit tests cannot depend on developer or CI configuration.
for (const [name, value] of Object.entries(unitTestEnvironment)) {
  process.env[name] = value;
}
