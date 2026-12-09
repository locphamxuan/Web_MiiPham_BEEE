import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Permission } from '@b2b/shared';

export const PERMISSIONS_KEY = 'permissions';
/** All listed permissions are required. */
export const RequirePermissions = (...perms: Permission[]) => SetMetadata(PERMISSIONS_KEY, perms);

export interface StaffPrincipal {
  id: string;
  email: string;
  fullName: string;
  roleCode: string;
  permissions: string[];
}

export interface CustomerPrincipal {
  id: string;
  email: string | null;
  fullName: string;
}

export const CurrentStaff = createParamDecorator((_: unknown, ctx: ExecutionContext): StaffPrincipal => {
  return ctx.switchToHttp().getRequest().staff;
});

export const CurrentCustomer = createParamDecorator((_: unknown, ctx: ExecutionContext): CustomerPrincipal | undefined => {
  return ctx.switchToHttp().getRequest().customer;
});
