import { describe, expect, it } from 'vitest';
import { isValidRequestId, requestIdFromHeader } from './request-id.js';

describe('requestIdFromHeader', () => {
  it('keeps a valid incoming ID', () => {
    expect(requestIdFromHeader('client-request_123')).toBe('client-request_123');
  });

  it.each(['bad id', 'x'.repeat(65)])('replaces invalid IDs', (incomingId) => {
    const requestId = requestIdFromHeader(incomingId);

    expect(requestId).not.toBe(incomingId);
    expect(isValidRequestId(requestId)).toBe(true);
  });
});
