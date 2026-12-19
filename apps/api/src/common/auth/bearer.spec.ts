import { describe, expect, it } from 'vitest';
import { hasDuplicateAuthorizationHeader, parseBearerHeader } from './bearer.js';

describe('parseBearerHeader', () => {
  it('accepts a well-formed bearer token', () => {
    expect(parseBearerHeader('Bearer abcdefghij.klmnopqrst.uvwxyz1234')).toEqual({
      kind: 'token',
      token: 'abcdefghij.klmnopqrst.uvwxyz1234',
    });
  });
  it.each([
    undefined,
    ['Bearer abcdefghij.klmnopqrst.uvwxyz1234'],
    'Basic abcdefghij.klmnopqrst.uvwxyz1234',
    'Bearer  abcdefghij.klmnopqrst.uvwxyz1234',
    'Bearer short.token.value',
    'Bearer abcdefghij.klmnopqrst.uvwxyz1234!',
  ])('rejects invalid header %j', (value) => {
    expect(parseBearerHeader(value)).not.toHaveProperty('kind', 'token');
  });
  it('accepts a lowercase bearer scheme and ignores tokens outside the header', () => {
    expect(parseBearerHeader('bearer abcdefghij.klmnopqrst.uvwxyz1234').kind).toBe('token');
    expect(parseBearerHeader(undefined)).toEqual({ kind: 'missing' });
  });
});

describe('hasDuplicateAuthorizationHeader', () => {
  it('detects duplicate names case-insensitively in the raw header list', () => {
    expect(
      hasDuplicateAuthorizationHeader([
        'Authorization',
        'Bearer one',
        'authorization',
        'Bearer two',
      ]),
    ).toBe(true);
  });
  it('accepts a single authorization header', () => {
    expect(hasDuplicateAuthorizationHeader(['authorization', 'Bearer one'])).toBe(false);
  });
});
