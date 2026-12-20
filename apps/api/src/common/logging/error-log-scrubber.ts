const credentialAssignment =
  /(\b(?:password(?:hash)?|passwd|passphrase|access[_-]?token|refresh[_-]?token|token(?:hash)?|authorization|api[_-]?key|store[_-]?key|secret)\b["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|Bearer\s+[^\s,;})\]]+|[^\s,;})\]]+)/gi;

export function scrubCredentialText(value: string): string {
  return value.replace(credentialAssignment, '$1[REDACTED]');
}

export function scrubErrorForLog(error: unknown): {
  name: string;
  message: string;
  stack?: string;
} {
  if (error instanceof Error) {
    return {
      name: scrubCredentialText(error.name),
      message: scrubCredentialText(error.message),
      ...(error.stack === undefined ? {} : { stack: scrubCredentialText(error.stack) }),
    };
  }

  return { name: 'Error', message: scrubCredentialText(String(error)) };
}
