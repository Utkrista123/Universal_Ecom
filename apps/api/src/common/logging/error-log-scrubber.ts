const credentialAssignment =
  /(\b(?:password(?:hash)?|passwd|passphrase|access[_-]?token|refresh[_-]?token|token(?:hash)?|authorization|api[_-]?key|store[_-]?key|secret)\b["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|Bearer\s+[^\s,;})\]]+|[^\s,;})\]]+)/gi;
const urlCredentials =
  /(\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?):\/\/[^:/?#\s]+:)[^@/?#\s]+(@)/gi;

export function scrubCredentialText(value: string): string {
  return value
    .replace(urlCredentials, '$1[REDACTED]$2')
    .replace(credentialAssignment, '$1[REDACTED]');
}

export type ScrubbedLogError =
  | { name: string; type: string; message: string; stack?: string }
  | { name: string; type: string; prismaCode: string | null; model: string | null };

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

export function scrubErrorForLog(error: unknown): ScrubbedLogError {
  const errorRecord = record(error);
  const name =
    error instanceof Error
      ? error.name
      : typeof errorRecord?.name === 'string'
        ? errorRecord.name
        : errorRecord?.constructor && typeof errorRecord.constructor === 'function'
          ? errorRecord.constructor.name
          : 'Error';

  if (name.startsWith('Prisma')) {
    const meta = record(errorRecord?.meta);
    const model = meta?.modelName ?? meta?.model;
    return {
      name,
      type: name,
      prismaCode: typeof errorRecord?.code === 'string' ? errorRecord.code : null,
      model: typeof model === 'string' ? model : null,
    };
  }

  if (error instanceof Error) {
    return {
      name: scrubCredentialText(error.name),
      type: error.name,
      message: scrubCredentialText(error.message),
      ...(error.stack === undefined ? {} : { stack: scrubCredentialText(error.stack) }),
    };
  }

  return { name: 'Error', type: 'Error', message: scrubCredentialText(String(error)) };
}

export function formatErrorForLog(error: unknown): string {
  const safeError = scrubErrorForLog(error);
  if ('prismaCode' in safeError) {
    return `${safeError.name} code=${safeError.prismaCode ?? 'unknown'} model=${safeError.model ?? 'unknown'}`;
  }
  return safeError.stack ?? `${safeError.name}: ${safeError.message}`;
}
