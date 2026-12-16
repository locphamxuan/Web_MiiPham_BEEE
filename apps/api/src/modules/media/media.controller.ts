/// <reference types="multer" />
import { BadRequestException, Controller, Delete, Get, HttpCode, Param, Post, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import sharp, { type OutputInfo } from 'sharp';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { Permission } from '@b2b/shared';
import { StaffAuthGuard } from '../../common/guards/staff-auth.guard.js';
import { CurrentStaff, RequirePermissions, StaffPrincipal } from '../../common/decorators/auth.decorators.js';
import { ZQuery } from '../../common/pipes/zod.pipe.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { paginate, skipTake } from '../../common/utils/pagination.js';
import { StorageService } from './storage.service.js';

const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']);

@ApiTags('admin/media')
@Controller('admin/media')
@UseGuards(StaffAuthGuard)
export class MediaController {
  constructor(private readonly prisma: PrismaService, private readonly storage: StorageService) {}

  @Get()
  @RequirePermissions(Permission.CatalogRead)
  async list(@ZQuery(z.object({ page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(40) })) q: { page: number; pageSize: number }) {
    const [items, total] = await Promise.all([
      this.prisma.mediaAsset.findMany({ orderBy: { createdAt: 'desc' }, ...skipTake(q.page, q.pageSize) }),
      this.prisma.mediaAsset.count(),
    ]);
    return paginate(items, total, q.page, q.pageSize);
  }

  @Post()
  @RequirePermissions(Permission.MediaWrite)
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } } })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_BYTES } }))
  async upload(@UploadedFile() file: Express.Multer.File | undefined, @CurrentStaff() staff: StaffPrincipal) {
    if (!file) throw new BadRequestException({ code: 'NO_FILE', message: 'Vui lòng chọn ảnh' });
    if (!ALLOWED.has(file.mimetype)) throw new BadRequestException({ code: 'INVALID_TYPE', message: 'Chỉ hỗ trợ ảnh JPG, PNG, WEBP, GIF, AVIF' });
    let output: { data: Buffer; info: OutputInfo };
    try {
      // Re-encoding strips metadata (EXIF/GPS) and neutralises malformed/polyglot files.
      output = await sharp(file.buffer).rotate().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer({ resolveWithObject: true });
    } catch {
      throw new BadRequestException({ code: 'INVALID_IMAGE', message: 'Tệp ảnh không hợp lệ' });
    }
    const now = new Date();
    const key = `uploads/${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, '0')}/${randomUUID()}.webp`;
    const url = await this.storage.put(key, output.data, 'image/webp');
    return this.prisma.mediaAsset.create({
      data: { key, url, mimeType: 'image/webp', size: output.info.size, width: output.info.width, height: output.info.height, alt: file.originalname.slice(0, 200), uploadedById: staff.id },
    });
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions(Permission.MediaWrite)
  async remove(@Param('id') id: string) {
    const asset = await this.prisma.mediaAsset.findUniqueOrThrow({ where: { id } });
    await this.storage.remove(asset.key).catch(() => undefined);
    await this.prisma.mediaAsset.delete({ where: { id } });
  }
}
