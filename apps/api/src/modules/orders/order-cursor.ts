import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

const cursorData = z.strictObject({
  createdAt: z.iso.datetime({ precision: 3 }),
  id: z.uuid(),
});
export class InvalidOrderCursor extends Error {
  constructor() {
    super('The order cursor is invalid.');
  }
}

function signature(payload: string, secret: string, scope: string): string {
  return createHmac('sha256', secret)
    .update(`order-cursor:${scope}:${payload}`)
    .digest('base64url');
}

export function signCursorPayload(payload: string, secret: string, scope: string): string {
  return `${payload}.${signature(payload, secret, scope)}`;
}

export function verifyCursorPayload(value: unknown, secret: string, scope: string): string {
  if (typeof value !== 'string' || value.length > 1024) throw new InvalidOrderCursor();
  const [payload, supplied] = value.split('.');
  if (
    !payload ||
    !supplied ||
    !/^[A-Za-z0-9_-]+$/.test(payload) ||
    !/^[A-Za-z0-9_-]{43}$/.test(supplied)
  )
    throw new InvalidOrderCursor();
  if (!timingSafeEqual(Buffer.from(supplied), Buffer.from(signature(payload, secret, scope))))
    throw new InvalidOrderCursor();
  if (Buffer.from(payload, 'base64url').toString('base64url') !== payload)
    throw new InvalidOrderCursor();
  return Buffer.from(payload, 'base64url').toString('utf8');
}

export function encodeOrderCursor(
  row: { createdAt: Date; id: string },
  secret: string,
  scope: string,
): string {
  const payload = Buffer.from(
    JSON.stringify({ createdAt: row.createdAt.toISOString(), id: row.id }),
  ).toString('base64url');
  return signCursorPayload(payload, secret, scope);
}

export function decodeOrderCursor(
  value: unknown,
  secret: string,
  scope: string,
): { createdAt: Date; id: string } | undefined {
  if (value === undefined) return undefined;
  try {
    const decoded: unknown = JSON.parse(verifyCursorPayload(value, secret, scope));
    const row = cursorData.parse(decoded);
    const createdAt = new Date(row.createdAt);
    if (!Number.isFinite(createdAt.getTime()) || createdAt.toISOString() !== row.createdAt)
      throw new InvalidOrderCursor();
    return { createdAt, id: row.id };
  } catch {
    throw new InvalidOrderCursor();
  }
}
