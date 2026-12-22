import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Environment } from './env.schema.js';

@Injectable()
export class AppConfigService {
  constructor(private readonly config: ConfigService<Environment, true>) {}

  get settings(): Environment {
    return {
      NODE_ENV: this.config.getOrThrow('NODE_ENV', { infer: true }),
      DOCS_ENABLED: this.config.getOrThrow('DOCS_ENABLED', { infer: true }),
      LOG_LEVEL: this.config.getOrThrow('LOG_LEVEL', { infer: true }),
      TRUST_PROXY: this.config.getOrThrow('TRUST_PROXY', { infer: true }),
      RATE_LIMIT_TTL_SECONDS: this.config.getOrThrow('RATE_LIMIT_TTL_SECONDS', { infer: true }),
      RATE_LIMIT_MAX: this.config.getOrThrow('RATE_LIMIT_MAX', { infer: true }),
      LOGIN_MAX_FAILED_ATTEMPTS: this.config.getOrThrow('LOGIN_MAX_FAILED_ATTEMPTS', {
        infer: true,
      }),
      LOGIN_LOCK_MINUTES: this.config.getOrThrow('LOGIN_LOCK_MINUTES', { infer: true }),
      AUTH_RATE_LIMIT_MAX: this.config.getOrThrow('AUTH_RATE_LIMIT_MAX', { infer: true }),
      AUTH_RATE_LIMIT_TTL_SECONDS: this.config.getOrThrow('AUTH_RATE_LIMIT_TTL_SECONDS', {
        infer: true,
      }),
      STAFF_AUTH_RATE_LIMIT_MAX: this.config.getOrThrow('STAFF_AUTH_RATE_LIMIT_MAX', {
        infer: true,
      }),
      STAFF_AUTH_RATE_LIMIT_TTL_SECONDS: this.config.getOrThrow(
        'STAFF_AUTH_RATE_LIMIT_TTL_SECONDS',
        { infer: true },
      ),
      PLATFORM_READ_RATE_LIMIT_MAX: this.config.getOrThrow('PLATFORM_READ_RATE_LIMIT_MAX', {
        infer: true,
      }),
      PLATFORM_WRITE_RATE_LIMIT_MAX: this.config.getOrThrow('PLATFORM_WRITE_RATE_LIMIT_MAX', {
        infer: true,
      }),
      PLATFORM_RATE_LIMIT_TTL_SECONDS: this.config.getOrThrow('PLATFORM_RATE_LIMIT_TTL_SECONDS', {
        infer: true,
      }),
      STAFF_LOGIN_MAX_FAILED_ATTEMPTS: this.config.getOrThrow('STAFF_LOGIN_MAX_FAILED_ATTEMPTS', {
        infer: true,
      }),
      STAFF_LOGIN_LOCK_MINUTES: this.config.getOrThrow('STAFF_LOGIN_LOCK_MINUTES', { infer: true }),
      API_PORT: this.config.getOrThrow('API_PORT', { infer: true }),
      API_BASE_URL: this.config.getOrThrow('API_BASE_URL', { infer: true }),
      STOREFRONT_URL: this.config.get('STOREFRONT_URL', { infer: true }),
      STOREFRONT_URLS: this.config.get('STOREFRONT_URLS', { infer: true }),
      ADMIN_URL: this.config.getOrThrow('ADMIN_URL', { infer: true }),
      DATABASE_URL: this.config.getOrThrow('DATABASE_URL', { infer: true }),
      TEST_DATABASE_URL: this.config.get('TEST_DATABASE_URL', { infer: true }),
      REDIS_URL: this.config.getOrThrow('REDIS_URL', { infer: true }),
      JWT_ACCESS_SECRET_CUSTOMER: this.config.getOrThrow('JWT_ACCESS_SECRET_CUSTOMER', {
        infer: true,
      }),
      JWT_ACCESS_SECRET_STAFF: this.config.getOrThrow('JWT_ACCESS_SECRET_STAFF', { infer: true }),
      ORDER_CONFIRMATION_SECRET: this.config.getOrThrow('ORDER_CONFIRMATION_SECRET', {
        infer: true,
      }),
      REFRESH_TOKEN_PEPPER: this.config.getOrThrow('REFRESH_TOKEN_PEPPER', { infer: true }),
      ACCESS_TOKEN_TTL_MINUTES: this.config.getOrThrow('ACCESS_TOKEN_TTL_MINUTES', {
        infer: true,
      }),
      REFRESH_TOKEN_TTL_DAYS: this.config.getOrThrow('REFRESH_TOKEN_TTL_DAYS', { infer: true }),
      SMTP_HOST: this.config.getOrThrow('SMTP_HOST', { infer: true }),
      SMTP_PORT: this.config.getOrThrow('SMTP_PORT', { infer: true }),
      SMTP_USER: this.config.get('SMTP_USER', { infer: true }),
      SMTP_PASSWORD: this.config.get('SMTP_PASSWORD', { infer: true }),
      EMAIL_FROM: this.config.getOrThrow('EMAIL_FROM', { infer: true }),
      STORAGE_DRIVER: this.config.get('STORAGE_DRIVER', { infer: true }),
      STORAGE_LOCAL_PATH: this.config.get('STORAGE_LOCAL_PATH', { infer: true }),
      S3_ENDPOINT: this.config.get('S3_ENDPOINT', { infer: true }),
      S3_ACCESS_KEY_ID: this.config.get('S3_ACCESS_KEY_ID', { infer: true }),
      S3_SECRET_ACCESS_KEY: this.config.get('S3_SECRET_ACCESS_KEY', { infer: true }),
      S3_BUCKET: this.config.get('S3_BUCKET', { infer: true }),
      MEDIA_PUBLIC_URL: this.config.get('MEDIA_PUBLIC_URL', { infer: true }),
      KHALTI_SECRET_KEY: this.config.get('KHALTI_SECRET_KEY', { infer: true }),
      ESEWA_SECRET_KEY: this.config.get('ESEWA_SECRET_KEY', { infer: true }),
      PAYMENT_ENCRYPTION_KEY: this.config.get('PAYMENT_ENCRYPTION_KEY', { infer: true }),
      SENTRY_DSN: this.config.get('SENTRY_DSN', { infer: true }),
    };
  }
}
