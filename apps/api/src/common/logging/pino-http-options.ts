import type { IncomingMessage, ServerResponse } from 'node:http';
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

export function buildPinoHttpOptions(
  settings: PinoHttpSettings,
  { includeTransport = true }: BuildPinoHttpOptionsOverrides = {},
): BuiltPinoHttpOptions {
  const pinoHttp: PinoHttpOptions = {
    level: settings.LOG_LEVEL,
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
