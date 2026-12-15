import { describe, expect, it } from 'vitest';
import { requestLogRedaction } from './request-redaction.js';

describe('requestLogRedaction', () => {
  it('redacts authorization, cookie, response cookie, and sensitive fields', () => {
    expect(requestLogRedaction).toEqual({
      paths: expect.arrayContaining([
        'req.headers.authorization',
        'req.headers.cookie',
        'res.headers["set-cookie"]',
        'password',
        '*.token',
        '*.*.secret',
      ]),
      censor: '[REDACTED]',
    });
  });
});
