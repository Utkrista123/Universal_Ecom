import { describe, expect, it } from 'vitest';
import { staffLoginTracker, staffRefreshTracker } from './staff-throttle.js';

describe('staff auth throttler trackers', () => {
  it('shares login bucket across email casing and whitespace variants without exposing email', () => {
    const first = staffLoginTracker({ ip: '127.0.0.1', body: { email: ' Staff@Example.test ' } });
    const second = staffLoginTracker({ ip: '127.0.0.1', body: { email: 'staff@example.TEST' } });
    expect(first).toBe(second);
    expect(first).not.toContain('staff@example.test');
    expect(first).toMatch(/^127\.0\.0\.1:[a-f0-9]{64}$/);
  });

  it.each([undefined, null, 4, 'x'.repeat(321)])(
    'uses a stable invalid-email bucket for malformed email %s',
    (email) => {
      expect(staffLoginTracker({ ip: '127.0.0.1', body: { email } })).toBe('127.0.0.1:invalid');
    },
  );

  it('keys refresh requests by IP only', () => {
    expect(staffRefreshTracker({ ip: '127.0.0.1', body: { refreshToken: 'secret' } })).toBe(
      '127.0.0.1',
    );
  });
});
