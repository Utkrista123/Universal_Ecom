import { createStaffClient } from '@repo/sdk';
import { ACCESS_COOKIE, apiUrl } from './session';
import { cookies } from 'next/headers';

export async function staffClient() {
  const token = (await cookies()).get(ACCESS_COOKIE)?.value;
  return token ? createStaffClient(apiUrl(), token) : null;
}

export function errorCode(error: unknown, status?: number): string {
  if (typeof error === 'object' && error && 'error' in error) {
    const value = (error as { error?: { code?: unknown } }).error?.code;
    if (typeof value === 'string') return value;
  }
  return status === 429 ? 'RATE_LIMITED' : status === 401 ? 'UNAUTHORIZED' : 'UNKNOWN';
}

export function formatDate(value: string, timeZone = 'Asia/Kathmandu') {
  return new Intl.DateTimeFormat('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone,
  }).format(new Date(value));
}
