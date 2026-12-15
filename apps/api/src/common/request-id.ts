import { randomUUID } from 'node:crypto';

const requestIdPattern = /^[A-Za-z0-9._-]{8,64}$/;

export function isValidRequestId(value: unknown): value is string {
  return typeof value === 'string' && requestIdPattern.test(value);
}

export function requestIdFromHeader(value: string | string[] | undefined): string {
  return isValidRequestId(value) ? value : randomUUID();
}
