import { describe, expect, it } from 'vitest';
import { assertNotLocked, failedLoginUpdate, issuedBeforeRevocation, LOCK_MINUTES, MAX_FAILED_LOGINS } from './login-protection.js';

const now = new Date('2026-12-10T10:00:00Z');

describe('login protection', () => {
  it('locks after the maximum number of consecutive failures', () => {
    let acc = { failedLoginCount: 0, lockedUntil: null as Date | null };
    for (let i = 1; i < MAX_FAILED_LOGINS; i++) {
      acc = { ...acc, ...failedLoginUpdate(acc, now) };
      expect(acc.lockedUntil).toBeNull();
    }
    const locked = failedLoginUpdate(acc, now);
    expect(locked.lockedUntil?.getTime()).toBe(now.getTime() + LOCK_MINUTES * 60_000);
    expect(() => assertNotLocked({ failedLoginCount: 0, lockedUntil: locked.lockedUntil! }, now)).toThrow(/tạm khoá/);
  });

  it('starts counting again once a lock has expired', () => {
    const expired = { failedLoginCount: 4, lockedUntil: new Date(now.getTime() - 1000) };
    expect(failedLoginUpdate(expired, now)).toEqual({ failedLoginCount: 1 });
    expect(() => assertNotLocked(expired, now)).not.toThrow();
  });

  it('rejects tokens issued before a password change', () => {
    const changed = new Date('2026-12-10T10:00:00.700Z');
    expect(issuedBeforeRevocation(Math.floor(changed.getTime() / 1000) - 1, changed)).toBe(true);
    expect(issuedBeforeRevocation(Math.floor(changed.getTime() / 1000), changed)).toBe(false);
    expect(issuedBeforeRevocation(123, null)).toBe(false);
  });
});
