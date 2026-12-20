import type { IncomingMessage, ServerResponse } from 'node:http';
import { stdSerializers } from 'pino';
import type { Options as PinoHttpOptions } from 'pino-http';
import type { Environment } from '../../config/env.schema.js';
import { isValidRequestId, requestIdFromHeader } from '../request-id.js';
import { requestLogRedaction } from './request-redaction.js';

type PinoHttpSettings = Pick<Environment, 'LOG_LEVEL' | 'NODE_ENV'>;

interface BuildPinoHttpOptionsOverrides {
  includeTransport?: boolean;
}

export interface BuiltPinoHttpOptions {
  pinoHttp: PinoHttpOptions;
  assignResponse: true;
}

export function pathWithoutQuery(url: string | undefined): string {
  if (url === undefined) return '';
  const queryIndex = url.indexOf('?');
  const fragmentIndex = url.indexOf('#');
  const end = [queryIndex, fragmentIndex]
    .filter((index) => index >= 0)
    .reduce((smallest, index) => Math.min(smallest, index), url.length);
  return url.slice(0, end);
}

export function buildPinoHttpOptions(
  settings: PinoHttpSettings,
  { includeTransport = true }: BuildPinoHttpOptionsOverrides = {},
): BuiltPinoHttpOptions {
  const pinoHttp: PinoHttpOptions = {
    level: settings.LOG_LEVEL,
    serializers: {
      req: (request) => {
        const { query: _query, ...safeRequest } = stdSerializers.req(request);
        return { ...safeRequest, url: pathWithoutQuery(request.url) };
      },
    },
    transport:
      includeTransport && settings.NODE_ENV === 'development'
        ? { target: 'pino-pretty', options: { colorize: true } }
        : undefined,
    redact: requestLogRedaction,
    genReqId: (request: IncomingMessage, response: ServerResponse) => {
      const responseRequestId = response.getHeader('X-Request-Id');
      const requestId = isValidRequestId(responseRequestId)
        ? responseRequestId
        : requestIdFromHeader(request.headers['x-request-id']);
      response.setHeader('X-Request-Id', requestId);
      return requestId;
    },
    autoLogging: {
      ignore: (request) =>
        ['/v1/health/live', '/v1/health/ready'].includes(request.url?.split('?')[0] ?? ''),
    },
  };

  return { pinoHttp, assignResponse: true };
}
