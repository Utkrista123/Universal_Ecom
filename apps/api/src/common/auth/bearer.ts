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

export function hasDuplicateAuthorizationHeader(
  rawHeaders: readonly string[] | undefined,
): boolean {
  if (!rawHeaders) return false;
  let count = 0;
  for (let index = 0; index < rawHeaders.length; index += 2) {
    if (rawHeaders[index]?.toLowerCase() === 'authorization') count++;
  }
  return count > 1;
}
