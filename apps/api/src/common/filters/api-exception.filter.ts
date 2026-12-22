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
import { scrubErrorForLog } from '../logging/error-log-scrubber.js';

import { PurchasingError, lineIssue, type LineIssue } from '../purchasing-error.js';
type ErrorCode =
  | 'ORDER_NOT_FOUND'
  | 'INVALID_CURSOR'
  | 'INVALID_ORDER_TRANSITION'
  | 'ORDER_STATE_CHANGED'
  | 'RESTOCK_FAILED'
  | 'IDEMPOTENCY_KEY_REQUIRED'
  | 'IDEMPOTENCY_KEY_REUSED'
  | 'CART_ALREADY_CHECKED_OUT'
  | 'CART_EMPTY'
  | 'CART_CURRENCY_MISMATCH'
  | 'PAYMENT_METHOD_UNAVAILABLE'
  | 'CART_NOT_FOUND'
  | 'CART_TOTAL_EXCEEDED'
  | 'CART_LINE_LIMIT'
  | 'CART_QUANTITY_LIMIT'
  | 'UNAVAILABLE'
  | 'OUT_OF_STOCK'
  | 'INSUFFICIENT_STOCK'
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
  | 'INTERNAL_ERROR'
  | 'AUTH_REQUIRED'
  | 'INVALID_ACCESS_TOKEN'
  | 'ACCESS_TOKEN_EXPIRED'
  | 'NO_ACTIVE_STORE'
  | 'INVALID_CREDENTIALS'
  | 'INVALID_REFRESH_TOKEN'
  | 'EMAIL_ALREADY_REGISTERED';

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
  ORDER_NOT_FOUND: 'Order not found.',
  INVALID_CURSOR: 'The pagination cursor is not valid.',
  INVALID_ORDER_TRANSITION: 'The requested fulfilment transition is not allowed.',
  ORDER_STATE_CHANGED: 'The order changed. Reload it before trying again.',
  RESTOCK_FAILED: 'Stock could not be restored. The order was not cancelled.',
  CART_NOT_FOUND: 'Cart not found.',
  CART_TOTAL_EXCEEDED: 'Cart total exceeds the maximum allowed amount.',
  CART_LINE_LIMIT: 'A cart can contain up to 20 lines.',
  CART_QUANTITY_LIMIT: 'A line can contain up to 10 units.',
  UNAVAILABLE: 'This item is unavailable.',
  OUT_OF_STOCK: 'This item is out of stock.',
  INSUFFICIENT_STOCK: 'The requested quantity is unavailable.',
  IDEMPOTENCY_KEY_REQUIRED: 'An Idempotency-Key header is required.',
  IDEMPOTENCY_KEY_REUSED: 'This idempotency key was used for a different request.',
  CART_ALREADY_CHECKED_OUT: 'This cart has already been checked out.',
  CART_EMPTY: 'The cart is empty.',
  CART_CURRENCY_MISMATCH: 'Cart currency does not match the store.',
  PAYMENT_METHOD_UNAVAILABLE: 'This payment method is unavailable.',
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
  AUTH_REQUIRED: 'Authentication is required.',
  INVALID_ACCESS_TOKEN: 'The access token is not valid.',
  ACCESS_TOKEN_EXPIRED: 'The access token has expired.',
  NO_ACTIVE_STORE: 'Select an active store before continuing.',
  INVALID_CREDENTIALS: 'The email or password is not correct.',
  INVALID_REFRESH_TOKEN: 'The refresh token is not valid.',
  EMAIL_ALREADY_REGISTERED: 'An account with this email already exists.',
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
      status === HttpStatus.UNAUTHORIZED &&
      [
        'AUTH_REQUIRED',
        'INVALID_ACCESS_TOKEN',
        'ACCESS_TOKEN_EXPIRED',
        'INVALID_CREDENTIALS',
        'INVALID_REFRESH_TOKEN',
      ].includes(code)
    ) {
      response.setHeader('WWW-Authenticate', 'Bearer');
    }
    if (
      status === HttpStatus.TOO_MANY_REQUESTS &&
      response.getHeader('Retry-After') === undefined
    ) {
      response.setHeader('Retry-After', this.config.settings.RATE_LIMIT_TTL_SECONDS);
    }

    // RESTOCK_FAILED is already logged with only order and variant identifiers.
    if (
      code !== 'RESTOCK_FAILED' &&
      (!(exception instanceof HttpException) || status >= HttpStatus.INTERNAL_SERVER_ERROR)
    ) {
      this.logger.error({ err: scrubErrorForLog(exception), requestId }, 'Unhandled request error');
    }

    const error: {
      code: ErrorCode;
      message: string;
      requestId: string;
      details?: ValidationDetail[] | LineIssue[];
    } = {
      code,
      message: errorMessageByCode[code],
      requestId,
    };

    if (code === 'VALIDATION_ERROR' && exception instanceof HttpException) {
      const details = readValidationDetails(exception.getResponse());
      if (details) error.details = details;
    }

    if (exception instanceof PurchasingError) {
      const checked = lineIssue.array().safeParse(exception.details);
      if (checked.success) error.details = checked.data;
    }
    response.status(status).json({ error });
  }
}
