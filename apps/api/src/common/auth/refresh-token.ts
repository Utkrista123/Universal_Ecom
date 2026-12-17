import { createHmac, randomBytes } from 'node:crypto';

export interface GeneratedRefreshToken {
  token: string;
  hash: string;
}

export function generateRefreshToken(): string {
  return `rt_${randomBytes(32).toString('base64url')}`;
}

export function hashRefreshToken(token: string, pepper: string): string {
  if (!isWellFormedRefreshToken(token)) throw new Error('Refresh token is malformed.');
  if (pepper.length === 0) throw new Error('Refresh token pepper is required.');
  return createHmac('sha256', pepper).update(token, 'utf8').digest('hex');
}

export function createRefreshToken(pepper: string): GeneratedRefreshToken {
  const token = generateRefreshToken();
  return { token, hash: hashRefreshToken(token, pepper) };
}

export function isWellFormedRefreshToken(value: unknown): value is string {
  return typeof value === 'string' && /^rt_[A-Za-z0-9_-]{20,128}$/.test(value);
}
