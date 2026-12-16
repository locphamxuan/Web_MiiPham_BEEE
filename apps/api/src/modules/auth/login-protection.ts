import { HttpException, HttpStatus } from '@nestjs/common';

/** Per-account brute-force protection (independent of client IP, which proxies can hide or spoof). */
export const MAX_FAILED_LOGINS = 5;
export const LOCK_MINUTES = 15;

interface Lockable {
  failedLoginCount: number;
  lockedUntil: Date | null;
}

export function assertNotLocked(account: Lockable | null | undefined, now = new Date()) {
  if (account?.lockedUntil && account.lockedUntil > now) {
    const minutes = Math.ceil((account.lockedUntil.getTime() - now.getTime()) / 60_000);
    throw new HttpException(
      { code: 'ACCOUNT_LOCKED', message: `Tài khoản tạm khoá do đăng nhập sai nhiều lần. Vui lòng thử lại sau ${minutes} phút hoặc đặt lại mật khẩu.` },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

/** Data to persist after a failed attempt: the counter, and a lock once the limit is reached. */
export function failedLoginUpdate(account: Lockable, now = new Date()) {
  const count = (account.lockedUntil && account.lockedUntil <= now ? 0 : account.failedLoginCount) + 1;
  return count >= MAX_FAILED_LOGINS
    ? { failedLoginCount: 0, lockedUntil: new Date(now.getTime() + LOCK_MINUTES * 60_000) }
    : { failedLoginCount: count };
}

export const successfulLoginUpdate = (now = new Date()) => ({ failedLoginCount: 0, lockedUntil: null, lastLoginAt: now });

/** JWT `iat` is in whole seconds: tokens issued before the password changed (or a forced logout) are rejected. */
export function issuedBeforeRevocation(iatSeconds: number | undefined, passwordChangedAt: Date | null | undefined) {
  if (!passwordChangedAt) return false;
  return (iatSeconds ?? 0) < Math.floor(passwordChangedAt.getTime() / 1000);
}
