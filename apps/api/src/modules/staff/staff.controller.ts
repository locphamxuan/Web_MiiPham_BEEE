import { BadRequestException, ConflictException, Controller, Get, HttpCode, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { ALL_PERMISSIONS, Permission, RoleCode } from '@b2b/shared';
import { StaffAuthGuard } from '../../common/guards/staff-auth.guard.js';
import { CurrentStaff, RequirePermissions, StaffPrincipal } from '../../common/decorators/auth.decorators.js';
import { ApiZodBody, ZBody } from '../../common/pipes/zod.pipe.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { TokenService } from '../auth/token.service.js';
import { hashPassword } from '../auth/password.js';

const createSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  fullName: z.string().trim().min(2).max(120),
  phone: z.string().trim().max(20).nullish(),
  roleId: z.string().min(1),
  password: z.string().min(8).max(128),
});
const updateSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  phone: z.string().trim().max(20).nullish(),
  roleId: z.string().min(1).optional(),
  isActive: z.boolean().optional(),
});
const passwordSchema = z.object({ password: z.string().min(8).max(128) });
const roleSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  permissions: z.array(z.enum(ALL_PERMISSIONS as [Permission, ...Permission[]])).optional(),
});

const SELECT = {
  id: true, email: true, fullName: true, phone: true, isActive: true, lastLoginAt: true, createdAt: true,
  role: { select: { id: true, code: true, name: true } },
} as const;

/** ADM-13: internal accounts & roles. */
@ApiTags('admin/staff')
@Controller('admin')
@UseGuards(StaffAuthGuard)
@RequirePermissions(Permission.StaffManage)
export class StaffController {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly tokens: TokenService) {}

  @Get('staff')
  list() {
    return this.prisma.staffUser.findMany({ where: { deletedAt: null }, orderBy: { createdAt: 'asc' }, select: SELECT });
  }

  @Post('staff')
  @ApiZodBody(createSchema)
  async create(@ZBody(createSchema) body: z.infer<typeof createSchema>) {
    const { password, ...rest } = body;
    const s = await this.prisma.staffUser.create({ data: { ...rest, passwordHash: await hashPassword(password) }, select: SELECT });
    await this.audit.log({ action: 'staff.create', entityType: 'StaffUser', entityId: s.id, after: s });
    return s;
  }

  @Patch('staff/:id')
  async update(@Param('id') id: string, @ZBody(updateSchema) body: z.infer<typeof updateSchema>, @CurrentStaff() me: StaffPrincipal) {
    const before = await this.prisma.staffUser.findFirstOrThrow({ where: { id, deletedAt: null }, select: SELECT });
    if (id === me.id && (body.isActive === false || (body.roleId && body.roleId !== before.role.id))) {
      throw new BadRequestException({ code: 'SELF_LOCKOUT', message: 'Bạn không thể tự khoá hoặc đổi vai trò của chính mình' });
    }
    const losingOwner = before.role.code === RoleCode.Owner && (body.isActive === false || (body.roleId && body.roleId !== before.role.id));
    if (losingOwner) {
      const owners = await this.prisma.staffUser.count({ where: { deletedAt: null, isActive: true, role: { code: RoleCode.Owner } } });
      if (owners <= 1) throw new ConflictException({ code: 'LAST_OWNER', message: 'Phải còn ít nhất một tài khoản chủ doanh nghiệp hoạt động' });
    }
    const s = await this.prisma.staffUser.update({ where: { id }, data: body, select: SELECT });
    if (body.isActive === false) await this.tokens.revokeAll('STAFF', id);
    await this.audit.log({ action: body.roleId ? 'staff.role_change' : 'staff.update', entityType: 'StaffUser', entityId: id, before, after: s });
    return s;
  }

  @Post('staff/:id/password')
  @HttpCode(200)
  async resetPassword(@Param('id') id: string, @ZBody(passwordSchema) body: z.infer<typeof passwordSchema>) {
    await this.prisma.staffUser.update({ where: { id }, data: { passwordHash: await hashPassword(body.password) } });
    await this.tokens.revokeAll('STAFF', id);
    await this.audit.log({ action: 'staff.password_reset', entityType: 'StaffUser', entityId: id });
    return { ok: true };
  }

  @Get('roles')
  async roles() {
    const roles = await this.prisma.role.findMany({ orderBy: { createdAt: 'asc' }, include: { _count: { select: { staff: true } } } });
    return { roles, allPermissions: ALL_PERMISSIONS };
  }

  @Patch('roles/:id')
  async updateRole(@Param('id') id: string, @ZBody(roleSchema) body: z.infer<typeof roleSchema>) {
    const before = await this.prisma.role.findUniqueOrThrow({ where: { id } });
    if (before.code === RoleCode.Owner && body.permissions) {
      throw new BadRequestException({ code: 'OWNER_ROLE_LOCKED', message: 'Không thể thu hẹp quyền của vai trò chủ doanh nghiệp' });
    }
    const role = await this.prisma.role.update({ where: { id }, data: body });
    await this.audit.log({ action: 'role.permissions_change', entityType: 'Role', entityId: id, before, after: role });
    return role;
  }
}
