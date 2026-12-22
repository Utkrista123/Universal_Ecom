import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { encodeOrderCursor, decodeOrderCursor, InvalidOrderCursor } from './order-cursor.js';

const secret = 'fake-throwaway-order-cursor-test-000000';
const scope = 'store-a:customer-a';
const row = {
  id: '019b1234-5678-7000-8000-123456789012',
  createdAt: new Date('2026-12-22T12:00:00.000Z'),
};
describe('order cursors', () => {
  it('round-trips the timestamp and ascending id tie-breaker', () => {
    expect(decodeOrderCursor(encodeOrderCursor(row, secret, scope), secret, scope)).toEqual(row);
    expect(decodeOrderCursor(undefined, secret, scope)).toBeUndefined();
  });
  it.each(['', '.', '%%%bad', 'a'.repeat(513), [], null, 12])(
    'rejects malformed cursors %j',
    (value) => {
      expect(() => decodeOrderCursor(value, secret, scope)).toThrow(InvalidOrderCursor);
    },
  );
  it('rejects changed data, a wrong scope and a wrong secret', () => {
    const cursor = encodeOrderCursor(row, secret, scope);
    const [payload, sig] = cursor.split('.');
    const edited = Buffer.from(
      JSON.stringify({ ...row, id: '019b1234-5678-7000-8000-123456789013' }),
    ).toString('base64url');
    expect(() => decodeOrderCursor(`${edited}.${sig}`, secret, scope)).toThrow(InvalidOrderCursor);
    expect(() => decodeOrderCursor(cursor, secret, 'store-b:customer-a')).toThrow(
      InvalidOrderCursor,
    );
    expect(() => decodeOrderCursor(cursor, secret + 'x', scope)).toThrow(InvalidOrderCursor);
    expect(() => decodeOrderCursor(`${payload}.${'a'.repeat(43)}`, secret, scope)).toThrow(
      InvalidOrderCursor,
    );
  });
  it.each([
    { id: row.id, createdAt: 'invalid' },
    { id: row.id, createdAt: '2026-02-30T12:00:00.000Z' },
    { id: 'not-a-uuid', createdAt: row.createdAt.toISOString() },
    { id: row.id, createdAt: row.createdAt.toISOString(), extra: true },
  ])('rejects invalid payloads even with a matching signature', (data) => {
    const payload = Buffer.from(JSON.stringify(data)).toString('base64url');
    const sig = createHmac('sha256', secret)
      .update(`order-cursor:${scope}:${payload}`)
      .digest('base64url');
    expect(() => decodeOrderCursor(`${payload}.${sig}`, secret, scope)).toThrow(InvalidOrderCursor);
  });
});
