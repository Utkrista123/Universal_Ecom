import { describe, expect, it } from 'vitest';
import { isLoginLocked, nextFailedLoginState } from './lockout.js';

describe('login lockout calculations', () => {
  const now = new Date('2026-01-01T00:00:00Z');
  it.each([
    [0, 1, null],
    [8, 9, null],
    [9, 10, new Date('2026-01-01T00:15:00Z')],
  ])('increments count %i to %i', (count, expected, lockedUntil) => {
    expect(nextFailedLoginState(count, now, 10, 15)).toEqual({
      failedLoginCount: expected,
      lockedUntil,
    });
  });
  it('unlocks at and after expiry', () => {
    expect(isLoginLocked(new Date(now.getTime() + 1000), now)).toBe(true);
    expect(isLoginLocked(now, now)).toBe(false);
  });
});
