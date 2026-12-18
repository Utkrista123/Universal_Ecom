import { describe, expect, it } from 'vitest';
import {
  createRefreshToken,
  generateRefreshToken,
  hashRefreshToken,
  isWellFormedRefreshToken,
} from './refresh-token.js';

describe('refresh token helpers', () => {
  it('generates opaque tokens and peppered 64-character hashes', () => {
    const first = createRefreshToken('test-pepper-that-is-long-enough');
    const second = createRefreshToken('test-pepper-that-is-long-enough');
    expect(first.token).toMatch(/^rt_[A-Za-z0-9_-]{20,128}$/);
    expect(first.hash).toMatch(/^[a-f0-9]{64}$/);
    expect(isWellFormedRefreshToken(first.token)).toBe(true);
    expect(first.token).not.toBe(second.token);
  });

  it('hashes deterministically for a pepper and changes with a different pepper', () => {
    const token = generateRefreshToken();
    const first = hashRefreshToken(token, 'pepper-a');
    expect(hashRefreshToken(token, 'pepper-a')).toBe(first);
    expect(hashRefreshToken(token, 'pepper-b')).not.toBe(first);
  });

  it.each([null, '', 'rt_short', 'token_' + 'a'.repeat(50), 'rt_' + '!'.repeat(40)])(
    'rejects malformed token %s',
    (value) => expect(isWellFormedRefreshToken(value)).toBe(false),
  );
});
