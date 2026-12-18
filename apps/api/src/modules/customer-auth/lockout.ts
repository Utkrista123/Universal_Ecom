export interface LockoutState {
  failedLoginCount: number;
  lockedUntil: Date | null;
}

export function nextFailedLoginState(
  currentCount: number,
  now: Date,
  maxAttempts: number,
  lockMinutes: number,
): LockoutState {
  const failedLoginCount = currentCount + 1;
  return {
    failedLoginCount,
    lockedUntil:
      failedLoginCount >= maxAttempts ? new Date(now.getTime() + lockMinutes * 60_000) : null,
  };
}

export function isLoginLocked(lockedUntil: Date | null, now: Date): boolean {
  return lockedUntil !== null && lockedUntil.getTime() > now.getTime();
}
