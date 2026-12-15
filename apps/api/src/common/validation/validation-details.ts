export interface ValidationDetail {
  path: string;
  message: string;
}

export interface ValidationIssue {
  path?: readonly unknown[];
  message: string;
}

export function validationDetails(issues: readonly ValidationIssue[]): ValidationDetail[] {
  return issues.map((issue) => ({
    path:
      issue.path
        ?.map((segment) =>
          typeof segment === 'object' && segment !== null && 'key' in segment
            ? String(segment.key)
            : String(segment),
        )
        .join('.') ?? '',
    message: issue.message.slice(0, 200),
  }));
}
