import { describe, expect, it } from 'vitest';
import { staffLockUntil } from './staff-lockout.js';

describe('staff lockout escalation', () => {
  const now = new Date('2026-01-01T00:00:00.000Z');
  it.each([
    [4, null],
    [5, 1],
    [9, null],
    [10, 2],
    [15, 4],
    [20, 8],
    [25, 15],
    [100, 15],
  ])('sets the derived lock duration at failure count %i', (count, minutes) => {
    const result = staffLockUntil(count, now, 5, 1);
    expect(result?.getTime() ?? null).toBe(
      minutes === null ? null : now.getTime() + minutes * 60_000,
    );
  });
});
