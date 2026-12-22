import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Logger,
  UnauthorizedException,
  type ArgumentsHost,
} from '@nestjs/common';
import type { Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import type { AppConfigService } from '../../config/config.service.js';
import { ApiExceptionFilter } from './api-exception.filter.js';

function createResponse() {
  const headers = new Map<string, string | number>();
  let body: unknown;
  let statusCode: number | undefined;
  const response = {
    getHeader: (name: string) => headers.get(name),
    json: (value: unknown) => {
      body = value;
      return response;
    },
    setHeader: (name: string, value: string | number) => {
      headers.set(name, value);
      return response;
    },
    status: (value: number) => {
      statusCode = value;
      return response;
    },
  } as unknown as Response;

  return {
    response,
    get body() {
      return body;
    },
    get headerValues() {
      return headers;
    },
    get statusCode() {
      return statusCode;
    },
  };
}

function createFilter() {
  const logger = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  const config = { settings: { RATE_LIMIT_TTL_SECONDS: 60 } } as AppConfigService;
  return { filter: new ApiExceptionFilter(config), logger };
}

function createHost(response: Response, requestId = 'request-id-123') {
  return {
    switchToHttp: () => ({
      getRequest: () => ({ headers: {}, id: requestId }),
      getResponse: () => response,
    }),
  } as unknown as ArgumentsHost;
}

describe('ApiExceptionFilter', () => {
  it.each([
    ['ORDER_NOT_FOUND', 404],
    ['INVALID_CURSOR', 400],
    ['INVALID_ORDER_TRANSITION', 409],
    ['ORDER_STATE_CHANGED', 409],
    ['RESTOCK_FAILED', 503],
  ] as const)('preserves the order error %s without leaking supplied details', (code, status) => {
    const { filter, logger } = createFilter();
    logger.mockClear();
    const captured = createResponse();
    filter.catch(
      new HttpException('private database and contact details', status, { errorCode: code }),
      createHost(captured.response),
    );
    expect(captured.statusCode).toBe(status);
    expect(captured.body).toMatchObject({ error: { code, requestId: 'request-id-123' } });
    expect(JSON.stringify(captured.body)).not.toContain('private');
    expect(logger).not.toHaveBeenCalled();
  });

  it('preserves NO_ACTIVE_STORE on a 403 response', () => {
    const { filter } = createFilter();
    const captured = createResponse();
    filter.catch(
      new ForbiddenException('ignored', { errorCode: 'NO_ACTIVE_STORE' }),
      createHost(captured.response),
    );
    expect(captured.statusCode).toBe(403);
    expect(captured.body).toEqual({
      error: {
        code: 'NO_ACTIVE_STORE',
        message: 'Select an active store before continuing.',
        requestId: 'request-id-123',
      },
    });
  });
  it.each([
    ['AUTH_REQUIRED', 401, 'Authentication is required.'],
    ['INVALID_ACCESS_TOKEN', 401, 'The access token is not valid.'],
    ['ACCESS_TOKEN_EXPIRED', 401, 'The access token has expired.'],
    ['INVALID_CREDENTIALS', 401, 'The email or password is not correct.'],
    ['INVALID_REFRESH_TOKEN', 401, 'The refresh token is not valid.'],
    ['EMAIL_ALREADY_REGISTERED', 409, 'An account with this email already exists.'],
  ] as const)('maps %s to its shared error and status', (code, status, message) => {
    const { filter } = createFilter();
    const captured = createResponse();
    const exception =
      status === 401
        ? new UnauthorizedException('ignored', { errorCode: code })
        : new ConflictException('ignored', { errorCode: code });
    filter.catch(exception, createHost(captured.response));
    expect(captured.statusCode).toBe(status);
    expect(captured.body).toEqual({ error: { code, message, requestId: 'request-id-123' } });
    if (status === 401) expect(captured.headerValues.get('WWW-Authenticate')).toBe('Bearer');
  });

  it.each([
    [400, 'VALIDATION_ERROR', 'Request validation failed.'],
    [401, 'UNAUTHORIZED', 'Authentication is required.'],
    [403, 'FORBIDDEN', 'You do not have permission to perform this action.'],
    [404, 'NOT_FOUND', 'The requested resource was not found.'],
    [409, 'CONFLICT', 'The request conflicts with existing data.'],
    [429, 'RATE_LIMITED', 'Too many requests. Please try again later.'],
    [503, 'SERVICE_UNAVAILABLE', 'Service is not ready.'],
  ] as const)('maps HTTP %i to %s', (status, code, message) => {
    const { filter } = createFilter();
    const captured = createResponse();
    const exception = new HttpException('private input value', status);

    filter.catch(exception, createHost(captured.response));

    expect(captured.statusCode).toBe(status);
    expect(captured.body).toEqual({
      error: { code, message, requestId: 'request-id-123' },
    });
    expect(JSON.stringify(captured.body)).not.toContain('private input value');
    expect(captured.headerValues.get('X-Request-Id')).toBe('request-id-123');
    if (status === 429) {
      expect(captured.headerValues.get('Retry-After')).toBe(60);
    }
  });

  it('includes safe validation details from a validation exception', () => {
    const { filter } = createFilter();
    const captured = createResponse();
    const exception = new BadRequestException(
      { details: [{ path: 'name', message: 'String must be at most 20 characters.' }] },
      { errorCode: 'VALIDATION_ERROR' },
    );

    filter.catch(exception, createHost(captured.response));

    expect(captured.body).toEqual({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed.',
        requestId: 'request-id-123',
        details: [{ path: 'name', message: 'String must be at most 20 characters.' }],
      },
    });
  });

  it('returns a generic 500 and logs unknown errors with the request ID', () => {
    const { filter, logger } = createFilter();
    const captured = createResponse();
    const exception = new Error('database details and stack');

    filter.catch(exception, createHost(captured.response));

    expect(captured.statusCode).toBe(500);
    expect(captured.body).toEqual({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'Something went wrong.',
        requestId: 'request-id-123',
      },
    });
    expect(JSON.stringify(captured.body)).not.toContain('database details');
    expect(logger).toHaveBeenCalled();
  });
});
