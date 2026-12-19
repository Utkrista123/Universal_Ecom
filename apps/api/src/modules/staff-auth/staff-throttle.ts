import { createHash } from 'node:crypto';
import { normalizeIp } from '@nestjs/throttler';
import type { ExecutionContext } from '@nestjs/common';

interface TrackerRequest extends Record<string, unknown> {
  ip?: unknown;
  socket?: { remoteAddress?: string };
  body?: unknown;
}

function requestIp(request: TrackerRequest): string {
  const value = typeof request.ip === 'string' ? request.ip : request.socket?.remoteAddress;
  return normalizeIp(value ?? 'unknown');
}

export function staffLoginTracker(request: TrackerRequest): string {
  const ip = requestIp(request);
  const body = typeof request.body === 'object' && request.body !== null ? request.body : null;
  const email = body && 'email' in body ? body.email : undefined;
  if (typeof email !== 'string' || email.length > 320) return `${ip}:invalid`;
  const normalized = email.trim().toLowerCase();
  const digest = createHash('sha256').update(normalized).digest('hex');
  return `${ip}:${digest}`;
}

export function staffRefreshTracker(request: TrackerRequest): string {
  return requestIp(request);
}

export function appliesStaffThrottle(
  context: ExecutionContext,
  group: 'login' | 'refresh' | 'other',
): boolean {
  if (context.getClass().name !== 'StaffAuthController') return false;
  const handler = context.getHandler().name;
  if (group === 'login') return handler === 'login';
  if (group === 'refresh') return handler === 'refresh';
  return handler === 'logout' || handler === 'switchStore' || handler === 'me';
}
