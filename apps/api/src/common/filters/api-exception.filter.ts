import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { AppConfigService } from '../../config/config.service.js';
import { isValidRequestId, requestIdFromHeader } from '../request-id.js';
import type { ValidationDetail } from '../validation/validation-details.js';

type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'RATE_LIMITED'
  | 'SERVICE_UNAVAILABLE'
  | 'STORE_KEY_REQUIRED'
  | 'INVALID_STORE_KEY'
  | 'STORE_SUSPENDED'
  | 'INTERNAL_ERROR';

const errorCodeByStatus: Partial<Record<number, ErrorCode>> = {
  [HttpStatus.BAD_REQUEST]: 'VALIDATION_ERROR',
  [HttpStatus.UNAUTHORIZED]: 'UNAUTHORIZED',
  [HttpStatus.FORBIDDEN]: 'FORBIDDEN',
  [HttpStatus.NOT_FOUND]: 'NOT_FOUND',
  [HttpStatus.CONFLICT]: 'CONFLICT',
  [HttpStatus.TOO_MANY_REQUESTS]: 'RATE_LIMITED',
  [HttpStatus.SERVICE_UNAVAILABLE]: 'SERVICE_UNAVAILABLE',
};

const errorMessageByCode: Record<ErrorCode, string> = {
  VALIDATION_ERROR: 'Request validation failed.',
  UNAUTHORIZED: 'Authentication is required.',
  FORBIDDEN: 'You do not have permission to perform this action.',
  NOT_FOUND: 'The requested resource was not found.',
  CONFLICT: 'The request conflicts with existing data.',
  RATE_LIMITED: 'Too many requests. Please try again later.',
  SERVICE_UNAVAILABLE: 'Service is not ready.',
  STORE_KEY_REQUIRED: 'A valid store key is required.',
  INVALID_STORE_KEY: 'The store key is not valid.',
  STORE_SUSPENDED: 'This store is currently unavailable.',
  INTERNAL_ERROR: 'Something went wrong.',
};

function isErrorCode(value: string | undefined): value is ErrorCode {
  return value !== undefined && Object.hasOwn(errorMessageByCode, value);
}

function readValidationDetails(response: unknown): ValidationDetail[] | undefined {
  if (typeof response !== 'object' || response === null || !('details' in response)) {
    return undefined;
  }

  const details = response.details;
  if (
    !Array.isArray(details) ||
    !details.every(
      (detail: unknown) =>
        typeof detail === 'object' &&
        detail !== null &&
        'path' in detail &&
        typeof detail.path === 'string' &&
        'message' in detail &&
        typeof detail.message === 'string',
    )
  ) {
    return undefined;
  }

  return details;
}

@Injectable()
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  constructor(private readonly config: AppConfigService) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();
    const requestId = requestIdFromHeader(
      isValidRequestId(request.id) ? request.id : request.headers['x-request-id'],
    );
    const status =
      exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
    const providedCode = exception instanceof HttpException ? exception.errorCode : undefined;
    const code = isErrorCode(providedCode)
      ? providedCode
      : (errorCodeByStatus[status] ?? 'INTERNAL_ERROR');

    response.setHeader('X-Request-Id', requestId);
    if (
      status === HttpStatus.TOO_MANY_REQUESTS &&
      response.getHeader('Retry-After') === undefined
    ) {
      response.setHeader('Retry-After', this.config.settings.RATE_LIMIT_TTL_SECONDS);
    }

    if (!(exception instanceof HttpException) || status >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.error({ err: exception, requestId }, 'Unhandled request error');
    }

    const error: {
      code: ErrorCode;
      message: string;
      requestId: string;
      details?: ValidationDetail[];
    } = {
      code,
      message: errorMessageByCode[code],
      requestId,
    };

    if (code === 'VALIDATION_ERROR' && exception instanceof HttpException) {
      const details = readValidationDetails(exception.getResponse());
      if (details) error.details = details;
    }

    response.status(status).json({ error });
  }
}
