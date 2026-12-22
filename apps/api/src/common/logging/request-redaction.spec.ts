import { describe, expect, it } from 'vitest';
import { requestLogRedaction } from './request-redaction.js';

describe('requestLogRedaction', () => {
  it('redacts authorization, cookies, store keys, and sensitive fields', () => {
    expect(requestLogRedaction).toEqual({
      paths: expect.arrayContaining([
        'req.headers.authorization',
        'req.headers.cookie',
        'req.headers["x-order-token"]',
        'req.headers["x-store-key"]',
        'res.headers["set-cookie"]',
        'password',
        '*.token',
        '*.*.secret',
      ]),
      censor: '[REDACTED]',
    });
  });
});
