import { z } from 'zod';

const optionalString = z.preprocess(
  (value: unknown) => (value === '' ? undefined : value),
  z.string().optional(),
);

const defaultedNumber = (defaultValue: number) =>
  z.preprocess(
    (value: unknown) => (value === undefined ? defaultValue : value),
    z.coerce.number().int().positive(),
  );

const defaultedBoolean = (defaultValue: boolean) =>
  z.preprocess((value: unknown) => {
    if (value === undefined || value === '') return defaultValue;
    if (value === 'true') return true;
    if (value === 'false') return false;
    return value;
  }, z.boolean());

const environmentSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']),
    DOCS_ENABLED: defaultedBoolean(false),
    LOG_LEVEL: z.enum(['error', 'warn', 'info', 'debug']).default('info'),
    TRUST_PROXY: defaultedBoolean(false),
    RATE_LIMIT_TTL_SECONDS: defaultedNumber(60),
    RATE_LIMIT_MAX: defaultedNumber(100),
    LOGIN_MAX_FAILED_ATTEMPTS: defaultedNumber(10),
    LOGIN_LOCK_MINUTES: defaultedNumber(15),
    AUTH_RATE_LIMIT_MAX: defaultedNumber(10),
    AUTH_RATE_LIMIT_TTL_SECONDS: defaultedNumber(60),
    STAFF_AUTH_RATE_LIMIT_MAX: defaultedNumber(5),
    STAFF_AUTH_RATE_LIMIT_TTL_SECONDS: defaultedNumber(60),
    PLATFORM_READ_RATE_LIMIT_MAX: defaultedNumber(60),
    PLATFORM_WRITE_RATE_LIMIT_MAX: defaultedNumber(10),
    PLATFORM_RATE_LIMIT_TTL_SECONDS: defaultedNumber(60),
    STAFF_LOGIN_MAX_FAILED_ATTEMPTS: defaultedNumber(5),
    STAFF_LOGIN_LOCK_MINUTES: defaultedNumber(1),
    API_PORT: defaultedNumber(4000),
    API_BASE_URL: z.string().url(),
    STOREFRONT_URL: optionalString.refine(
      (value) => value === undefined || z.string().url().safeParse(value).success,
      'must be a valid URL',
    ),
    STOREFRONT_URLS: optionalString.refine(
      (value) =>
        value === undefined ||
        value.split(',').every((url) => z.string().url().safeParse(url.trim()).success),
      'must be a comma-separated list of valid URLs',
    ),
    ADMIN_URL: z.string().url(),
    DATABASE_URL: z.string().min(1),
    TEST_DATABASE_URL: optionalString,
    REDIS_URL: z.string().min(1),
    JWT_ACCESS_SECRET_CUSTOMER: z.string().min(16),
    JWT_ACCESS_SECRET_STAFF: z.string().min(16),
    ORDER_CONFIRMATION_SECRET: z.string().min(32),
    REFRESH_TOKEN_PEPPER: z.string().min(16),
    ACCESS_TOKEN_TTL_MINUTES: defaultedNumber(15),
    REFRESH_TOKEN_TTL_DAYS: defaultedNumber(30),
    SMTP_HOST: z.string().min(1),
    SMTP_PORT: z.coerce.number().int().positive(),
    SMTP_USER: optionalString,
    SMTP_PASSWORD: optionalString,
    EMAIL_FROM: z.string().min(1),
    STORAGE_DRIVER: optionalString,
    STORAGE_LOCAL_PATH: optionalString,
    S3_ENDPOINT: optionalString,
    S3_ACCESS_KEY_ID: optionalString,
    S3_SECRET_ACCESS_KEY: optionalString,
    S3_BUCKET: optionalString,
    MEDIA_PUBLIC_URL: optionalString,
    KHALTI_SECRET_KEY: optionalString,
    ESEWA_SECRET_KEY: optionalString,
    PAYMENT_ENCRYPTION_KEY: optionalString,
    SENTRY_DSN: optionalString,
  })
  .superRefine((environment, context) => {
    if (!environment.STOREFRONT_URL && !environment.STOREFRONT_URLS) {
      context.addIssue({
        code: 'custom',
        path: ['STOREFRONT_URLS'],
        message: 'STOREFRONT_URL or STOREFRONT_URLS must be configured',
      });
    }
    if (environment.NODE_ENV !== 'production') {
      return;
    }

    const secretNames = [
      'JWT_ACCESS_SECRET_CUSTOMER',
      'JWT_ACCESS_SECRET_STAFF',
      'ORDER_CONFIRMATION_SECRET',
      'REFRESH_TOKEN_PEPPER',
    ] as const;
    const secrets = secretNames.map((name) => environment[name]);

    secretNames.forEach((name) => {
      if (environment[name].length < 32) {
        context.addIssue({
          code: 'custom',
          path: [name],
          message: 'must be at least 32 characters in production',
        });
      }
      if (environment[name].toLowerCase().includes('change-me')) {
        context.addIssue({
          code: 'custom',
          path: [name],
          message: 'must be changed in production',
        });
      }
    });

    if (new Set(secrets).size !== secrets.length) {
      secretNames.forEach((name) => {
        context.addIssue({ code: 'custom', path: [name], message: 'must be unique in production' });
      });
    }
  });

export type Environment = z.infer<typeof environmentSchema>;

export function validateEnvironment(config: Record<string, unknown>): Environment {
  const result = environmentSchema.safeParse(config);

  if (!result.success) {
    const names = new Set(
      result.error.issues.map((issue) => String(issue.path[0] ?? 'environment')),
    );
    const details = [...names].map((name) => `- ${name}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${details}`);
  }

  return result.data;
}
