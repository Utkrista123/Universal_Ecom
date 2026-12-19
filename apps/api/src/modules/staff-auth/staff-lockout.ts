export function staffLockUntil(
  failedLoginCount: number,
  now: Date,
  maxAttempts: number,
  baseLockMinutes: number,
): Date | null {
  if (failedLoginCount < maxAttempts || failedLoginCount % maxAttempts !== 0) return null;
  const escalationLevel = Math.floor(failedLoginCount / maxAttempts) - 1;
  const lockMinutes = Math.min(baseLockMinutes * 2 ** escalationLevel, 15);
  return new Date(now.getTime() + lockMinutes * 60_000);
}
