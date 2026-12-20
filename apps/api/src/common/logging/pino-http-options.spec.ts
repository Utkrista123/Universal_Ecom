import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Options as PinoHttpOptions } from 'pino-http';
import { describe, expect, it, vi } from 'vitest';
import { buildPinoHttpOptions, pathWithoutQuery } from './pino-http-options.js';

function getPinoHttpOptions(settings: {
  NODE_ENV: 'development' | 'test' | 'production';
  LOG_LEVEL: 'error' | 'warn' | 'info' | 'debug';
}): PinoHttpOptions {
  return buildPinoHttpOptions(settings).pinoHttp;
}

function requestWithId(value?: string): IncomingMessage {
  return { headers: value === undefined ? {} : { 'x-request-id': value } } as IncomingMessage;
}

function responseWithHeaders(initialHeaders: Record<string, string> = {}) {
  const headers = new Map(Object.entries(initialHeaders));
  const response = {
    getHeader: vi.fn((name: string) => headers.get(name)),
    setHeader: vi.fn((name: string, value: string) => headers.set(name, value)),
  } as unknown as ServerResponse;
  return { response, headers };
}

describe('buildPinoHttpOptions', () => {
  it('keeps a valid incoming X-Request-Id and writes it to the response', () => {
    const options = getPinoHttpOptions({ NODE_ENV: 'test', LOG_LEVEL: 'info' });
    const { response, headers } = responseWithHeaders();
    const requestId = options.genReqId?.(requestWithId('client-request_123'), response);

    expect(requestId).toBe('client-request_123');
    expect(headers.get('X-Request-Id')).toBe('client-request_123');
  });

  it.each([
    ['invalid', requestWithId('bad id')],
    ['missing', requestWithId()],
  ])('generates and writes an ID when the incoming ID is %s', (_label, request) => {
    const options = getPinoHttpOptions({ NODE_ENV: 'test', LOG_LEVEL: 'info' });
    const { response, headers } = responseWithHeaders();
    const requestId = options.genReqId?.(request, response);

    expect(typeof requestId).toBe('string');
    expect(requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(headers.get('X-Request-Id')).toBe(requestId);
  });

  it('keeps the request redaction paths for credentials and secrets', () => {
    const paths = getPinoHttpOptions({ NODE_ENV: 'test', LOG_LEVEL: 'info' }).redact;
    const redactPaths = Array.isArray(paths) ? paths : paths?.paths;

    expect(redactPaths).toEqual(
      expect.arrayContaining([
        'req.headers.authorization',
        'req.headers.cookie',
        'req.headers["x-store-key"]',
        'res.headers["set-cookie"]',
        'password',
        '*.password',
        'token',
        '*.token',
        'secret',
        '*.secret',
        'apiKey',
        '*.apiKey',
      ]),
    );
  });

  it.each([
    ['/v1/store', '/v1/store'],
    ['/v1/store?view=full', '/v1/store'],
    ['/v1/store?token=a%3Fb%23c', '/v1/store'],
    ['/v1/store#details?token=secret', '/v1/store'],
  ])('serializes only the request path for %s', (url, expectedPath) => {
    const serializer = getPinoHttpOptions({ NODE_ENV: 'test', LOG_LEVEL: 'info' }).serializers?.req;
    if (typeof serializer !== 'function') throw new Error('Expected a request serializer.');

    const serialized = serializer({
      url,
      query: { token: 'secret-query-value' },
    } as unknown as IncomingMessage) as {
      url: string;
      query?: unknown;
    };
    expect(serialized.url).toBe(expectedPath);
    expect(serialized).not.toHaveProperty('query');
    expect(pathWithoutQuery(url)).toBe(expectedPath);
  });

  it('ignores health endpoints and keeps other paths', () => {
    const ignore = getPinoHttpOptions({ NODE_ENV: 'test', LOG_LEVEL: 'info' }).autoLogging;
    if (ignore === false || ignore === undefined || ignore === true) {
      throw new Error('Expected health endpoint ignore callback.');
    }

    expect(ignore.ignore?.({ url: '/v1/health/live?detail=1' } as IncomingMessage)).toBe(true);
    expect(ignore.ignore?.({ url: '/v1/health/ready' } as IncomingMessage)).toBe(true);
    expect(ignore.ignore?.({ url: '/v1/store' } as IncomingMessage)).toBe(false);
  });

  it('adds the pretty transport only in development', () => {
    expect(getPinoHttpOptions({ NODE_ENV: 'development', LOG_LEVEL: 'debug' }).transport).toEqual({
      target: 'pino-pretty',
      options: { colorize: true },
    });
    expect(getPinoHttpOptions({ NODE_ENV: 'test', LOG_LEVEL: 'info' }).transport).toBeUndefined();
    expect(
      buildPinoHttpOptions(
        { NODE_ENV: 'development', LOG_LEVEL: 'info' },
        { includeTransport: false },
      ).pinoHttp.transport,
    ).toBeUndefined();
  });

  it('enables response logger assignment for tenant request fields', () => {
    expect(buildPinoHttpOptions({ NODE_ENV: 'test', LOG_LEVEL: 'info' }).assignResponse).toBe(true);
  });
});
