export type BearerParseResult =
  { kind: 'missing' } | { kind: 'malformed' } | { kind: 'token'; token: string };

const bearerPattern = /^Bearer ([A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){2})$/i;

export function parseBearerHeader(value: unknown): BearerParseResult {
  if (value === undefined) return { kind: 'missing' };
  if (typeof value !== 'string') return { kind: 'malformed' };
  const match = bearerPattern.exec(value);
  const token = match?.[1];
  if (!token || token.length < 20 || token.length > 2048) return { kind: 'malformed' };
  return { kind: 'token', token };
}
