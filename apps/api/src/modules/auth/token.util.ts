import type { Request } from 'express';

export const COOKIE = {
  staffAccess: 'staff_at',
  staffRefresh: 'staff_rt',
  customerAccess: 'cus_at',
  customerRefresh: 'cus_rt',
} as const;

export function extractToken(req: Request, cookieName: string): string | undefined {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) return header.slice(7);
  return req.cookies?.[cookieName];
}
