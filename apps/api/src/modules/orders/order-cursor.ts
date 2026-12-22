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

export function encodeOrderCursor(
  row: { createdAt: Date; id: string },
  secret: string,
  scope: string,
): string {
  const payload = Buffer.from(
    JSON.stringify({ createdAt: row.createdAt.toISOString(), id: row.id }),
  ).toString('base64url');
  return `${payload}.${signature(payload, secret, scope)}`;
}

export function decodeOrderCursor(
  value: unknown,
  secret: string,
  scope: string,
): { createdAt: Date; id: string } | undefined {
  if (value === undefined) return undefined;
  try {
    if (
      typeof value !== 'string' ||
      value.length > 512 ||
      !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(value)
    )
      throw new InvalidOrderCursor();
    const [payload, supplied] = value.split('.') as [string, string];
    if (!timingSafeEqual(Buffer.from(supplied), Buffer.from(signature(payload, secret, scope))))
      throw new InvalidOrderCursor();
    const bytes = Buffer.from(payload, 'base64url');
    if (bytes.toString('base64url') !== payload) throw new InvalidOrderCursor();
    const decoded: unknown = JSON.parse(bytes.toString('utf8'));
    const row = cursorData.parse(decoded);
    const createdAt = new Date(row.createdAt);
    if (!Number.isFinite(createdAt.getTime()) || createdAt.toISOString() !== row.createdAt)
      throw new InvalidOrderCursor();
    return { createdAt, id: row.id };
  } catch {
    throw new InvalidOrderCursor();
  }
}
