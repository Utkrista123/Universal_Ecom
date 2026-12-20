import { Logger, ServiceUnavailableException, type ArgumentsHost } from '@nestjs/common';
import type { Response } from 'express';
import { HealthIndicatorService } from '@nestjs/terminus';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppConfigService } from '../../config/config.service.js';
import { ApiExceptionFilter } from '../../common/filters/api-exception.filter.js';
import { DatabaseProbeService } from '../../infra/database/database-probe.service.js';
import { DatabaseHealthIndicator } from './database-health.indicator.js';

function filterResponse(exception: unknown, requestId: string) {
  const config = { settings: { RATE_LIMIT_TTL_SECONDS: 60 } } as AppConfigService;
  let body: unknown;
  let status: number | undefined;
  const response = {
    getHeader: () => undefined,
    json: (value: unknown) => {
      body = value;
      return response;
    },
    setHeader: () => response,
    status: (value: number) => {
      status = value;
      return response;
    },
  } as unknown as Response;
  const host = {
    switchToHttp: () => ({
      getRequest: () => ({ headers: { 'x-request-id': requestId }, id: requestId }),
      getResponse: () => response,
    }),
  } as unknown as ArgumentsHost;

  new ApiExceptionFilter(config).catch(exception, host);
  return { body, status };
}

describe('DatabaseHealthIndicator', () => {
  afterEach(() => vi.restoreAllMocks());

  it('returns an up result after SELECT 1 succeeds', async () => {
    const checkConnection = vi.fn().mockResolvedValue(undefined);
    const indicator = new DatabaseHealthIndicator(
      { checkConnection } as unknown as DatabaseProbeService,
      new HealthIndicatorService(),
    );

    await expect(indicator.check('request-id-123')).resolves.toBeUndefined();
    expect(checkConnection).toHaveBeenCalledOnce();
  });

  it('logs a rejected query with the request ID and throws a safe 503', async () => {
    const logger = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const checkConnection = vi.fn().mockRejectedValue(new Error('private host and credentials'));
    const indicator = new DatabaseHealthIndicator(
      { checkConnection } as unknown as DatabaseProbeService,
      new HealthIndicatorService(),
    );

    const result = indicator.check('request-id-123');
    await expect(result).rejects.toBeInstanceOf(ServiceUnavailableException);
    const error = await result.catch((caught: unknown) => caught);
    expect(filterResponse(error, 'request-id-123')).toEqual({
      status: 503,
      body: {
        error: {
          code: 'SERVICE_UNAVAILABLE',
          message: 'Service is not ready.',
          requestId: 'request-id-123',
        },
      },
    });
    expect(JSON.stringify(error)).not.toContain('private host and credentials');
    expect(logger).toHaveBeenCalledWith(
      'Database health check failed.',
      undefined,
      'requestId=request-id-123',
    );
    expect(JSON.stringify(logger.mock.calls)).not.toContain('private host and credentials');
  });

  it('turns a query that exceeds two seconds into a safe 503', async () => {
    const logger = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const checkConnection = vi.fn(() => new Promise<never>(() => undefined));
    const indicator = new DatabaseHealthIndicator(
      { checkConnection } as unknown as DatabaseProbeService,
      new HealthIndicatorService(),
    );

    const result = indicator.check('request-id-456');
    await expect(result).rejects.toBeInstanceOf(ServiceUnavailableException);
    const error = await result.catch((caught: unknown) => caught);
    expect(filterResponse(error, 'request-id-456')).toEqual({
      status: 503,
      body: {
        error: {
          code: 'SERVICE_UNAVAILABLE',
          message: 'Service is not ready.',
          requestId: 'request-id-456',
        },
      },
    });
    expect(logger).toHaveBeenCalledWith(
      'Database health check failed.',
      undefined,
      'requestId=request-id-456',
    );
    expect(JSON.stringify(logger.mock.calls)).not.toContain('timeout of 2000ms exceeded');
    expect(JSON.stringify(error)).not.toContain('timeout of 2000ms exceeded');
  });
});
