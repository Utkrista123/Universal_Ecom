export interface ValidationDetail {
  path: string;
  message: string;
}

export interface ValidationIssue {
  path?: readonly unknown[];
  code?: string;
  keys?: readonly unknown[];
  message: string;
}

export function validationDetails(issues: readonly ValidationIssue[]): ValidationDetail[] {
  return issues.flatMap((issue) => {
    const basePath =
      issue.path?.map((segment) =>
        typeof segment === 'object' && segment !== null && 'key' in segment
          ? String(segment.key)
          : String(segment),
      ) ?? [];
    const unknownKeys =
      issue.code === 'unrecognized_keys'
        ? (issue.keys?.filter((key): key is string => typeof key === 'string') ?? [])
        : [];
    const paths =
      unknownKeys.length > 0 ? unknownKeys.map((key) => [...basePath, key]) : [basePath];

    return paths.map((path) => ({
      path: path.join('.'),
      message: issue.message.slice(0, 200),
    }));
  });
}
