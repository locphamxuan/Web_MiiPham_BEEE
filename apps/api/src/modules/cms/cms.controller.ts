import { Controller, Delete, Get, Header, HttpCode, NotFoundException, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Permission, slugify } from '@b2b/shared';
import { StaffAuthGuard } from '../../common/guards/staff-auth.guard.js';
import { RequirePermissions } from '../../common/decorators/auth.decorators.js';
import { ApiZodBody, toPatch, ZBody, ZQuery } from '../../common/pipes/zod.pipe.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { cleanHtml } from '../../common/utils/sanitize.js';
import { paginate, skipTake } from '../../common/utils/pagination.js';

const slug = z.string().trim().regex(/^[a-z0-9-]+$/).max(160);
const bannerSchema = z.object({
  title: z.string().trim().min(1).max(200),
  subtitle: z.string().trim().max(300).nullish(),
  imageUrl: z.string().url().max(1000),
  linkUrl: z.string().trim().max(1000).nullish(),
  sortOrder: z.number().int().default(0),
  isActive: z.boolean().default(true),
  startsAt: z.coerce.date().nullish(),
  endsAt: z.coerce.date().nullish(),
});
const pageSchema = z.object({
  slug: slug.optional(),
  title: z.string().trim().min(1).max(200),
  content: z.string().max(200_000),
  status: z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']).default('DRAFT'),
  seoTitle: z.string().trim().max(200).nullish(),
  seoDescription: z.string().trim().max(400).nullish(),
});
const postTopic = z.enum(['COSMETICS', 'SUPPLEMENTS', 'GINSENG']);
const postSchema = z.object({
  slug: slug.optional(),
  title: z.string().trim().min(1).max(200),
  excerpt: z.string().trim().max(500).nullish(),
  content: z.string().max(200_000),
  coverUrl: z.string().url().max(1000).nullish(),
  topic: postTopic.nullish(),
  status: z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']).default('DRAFT'),
});

/** ADM-12: banners, static pages, posts. */
@ApiTags('admin/cms')
@Controller('admin/cms')
@UseGuards(StaffAuthGuard)
@RequirePermissions(Permission.CmsWrite)
export class CmsAdminController {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  @Get('banners')
  banners() {
    return this.prisma.banner.findMany({ orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }] });
  }

  @Post('banners')
  @ApiZodBody(bannerSchema)
  async createBanner(@ZBody(bannerSchema) body: z.infer<typeof bannerSchema>) {
    const b = await this.prisma.banner.create({ data: body });
    await this.audit.log({ action: 'banner.create', entityType: 'Banner', entityId: b.id, after: b });
    return b;
  }

  @Patch('banners/:id')
  async updateBanner(@Param('id') id: string, @ZBody(toPatch(bannerSchema)) body: Partial<z.infer<typeof bannerSchema>>) {
    const b = await this.prisma.banner.update({ where: { id }, data: body });
    await this.audit.log({ action: 'banner.update', entityType: 'Banner', entityId: id, after: b });
    return b;
  }

  @Delete('banners/:id')
  @HttpCode(204)
  async deleteBanner(@Param('id') id: string) {
    await this.prisma.banner.delete({ where: { id } });
    await this.audit.log({ action: 'banner.delete', entityType: 'Banner', entityId: id });
  }

  @Get('pages')
  pages() {
    return this.prisma.page.findMany({ orderBy: { title: 'asc' } });
  }

  @Get('pages/:id')
  page(@Param('id') id: string) {
    return this.prisma.page.findUniqueOrThrow({ where: { id } });
  }

  @Post('pages')
  @ApiZodBody(pageSchema)
  async createPage(@ZBody(pageSchema) body: z.infer<typeof pageSchema>) {
    const p = await this.prisma.page.create({ data: { ...body, slug: body.slug ?? slugify(body.title), content: cleanHtml(body.content)! } });
    await this.audit.log({ action: 'page.create', entityType: 'Page', entityId: p.id });
    return p;
  }

  @Patch('pages/:id')
  async updatePage(@Param('id') id: string, @ZBody(toPatch(pageSchema)) body: Partial<z.infer<typeof pageSchema>>) {
    const p = await this.prisma.page.update({ where: { id }, data: { ...body, content: body.content === undefined ? undefined : cleanHtml(body.content)! } });
    await this.audit.log({ action: 'page.update', entityType: 'Page', entityId: id });
    return p;
  }

  @Delete('pages/:id')
  @HttpCode(204)
  async deletePage(@Param('id') id: string) {
    await this.prisma.page.delete({ where: { id } });
    await this.audit.log({ action: 'page.delete', entityType: 'Page', entityId: id });
  }

  @Get('posts')
  async posts(@ZQuery(z.object({ page: z.coerce.number().int().min(1).default(1) })) q: { page: number }) {
    const where = { deletedAt: null };
    const [items, total] = await Promise.all([
      this.prisma.post.findMany({ where, orderBy: { createdAt: 'desc' }, ...skipTake(q.page, 20), omit: { content: true } }),
      this.prisma.post.count({ where }),
    ]);
    return paginate(items, total, q.page, 20);
  }

  @Get('posts/:id')
  post(@Param('id') id: string) {
    return this.prisma.post.findFirstOrThrow({ where: { id, deletedAt: null } });
  }

  @Post('posts')
  @ApiZodBody(postSchema)
  async createPost(@ZBody(postSchema) body: z.infer<typeof postSchema>) {
    const p = await this.prisma.post.create({
      data: { ...body, slug: body.slug ?? slugify(body.title), content: cleanHtml(body.content)!, publishedAt: body.status === 'PUBLISHED' ? new Date() : null },
    });
    await this.audit.log({ action: 'post.create', entityType: 'Post', entityId: p.id });
    return p;
  }

  @Patch('posts/:id')
  async updatePost(@Param('id') id: string, @ZBody(toPatch(postSchema)) body: Partial<z.infer<typeof postSchema>>) {
    const before = await this.prisma.post.findUniqueOrThrow({ where: { id } });
    const p = await this.prisma.post.update({
      where: { id },
      data: {
        ...body,
        content: body.content === undefined ? undefined : cleanHtml(body.content)!,
        publishedAt: body.status === 'PUBLISHED' && !before.publishedAt ? new Date() : undefined,
      },
    });
    await this.audit.log({ action: 'post.update', entityType: 'Post', entityId: id });
    return p;
  }

  @Delete('posts/:id')
  @HttpCode(204)
  async deletePost(@Param('id') id: string) {
    const p = await this.prisma.post.findUniqueOrThrow({ where: { id } });
    await this.prisma.post.update({ where: { id }, data: { deletedAt: new Date(), status: 'ARCHIVED', slug: `${p.slug}-deleted-${Date.now()}` } });
    await this.audit.log({ action: 'post.delete', entityType: 'Post', entityId: id });
  }
}

const storePostQuery = z.object({ page: z.coerce.number().int().min(1).default(1), topic: postTopic.optional() });
const CACHE = 'public, max-age=60, stale-while-revalidate=300';

@ApiTags('store/cms')
@Controller('store')
export class CmsStoreController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('banners')
  @Header('Cache-Control', CACHE)
  banners() {
    const now = new Date();
    return this.prisma.banner.findMany({
      where: { isActive: true, AND: [{ OR: [{ startsAt: null }, { startsAt: { lte: now } }] }, { OR: [{ endsAt: null }, { endsAt: { gte: now } }] }] },
      orderBy: { sortOrder: 'asc' },
      select: { title: true, subtitle: true, imageUrl: true, linkUrl: true },
    });
  }

  @Get('pages/:slug')
  @Header('Cache-Control', CACHE)
  async page(@Param('slug') slug: string) {
    const p = await this.prisma.page.findFirst({ where: { slug, status: 'PUBLISHED' }, select: { slug: true, title: true, content: true, seoTitle: true, seoDescription: true, updatedAt: true } });
    if (!p) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Không tìm thấy trang' });
    return p;
  }

  @Get('posts')
  @Header('Cache-Control', CACHE)
  async posts(@ZQuery(storePostQuery) q: z.infer<typeof storePostQuery>) {
    const where = { status: 'PUBLISHED' as const, deletedAt: null, topic: q.topic };
    const [items, total] = await Promise.all([
      this.prisma.post.findMany({ where, orderBy: { publishedAt: 'desc' }, ...skipTake(q.page, 12), select: { slug: true, title: true, excerpt: true, coverUrl: true, topic: true, publishedAt: true } }),
      this.prisma.post.count({ where }),
    ]);
    return paginate(items, total, q.page, 12);
  }

  @Get('posts/:slug')
  @Header('Cache-Control', CACHE)
  async post(@Param('slug') slug: string) {
    const p = await this.prisma.post.findFirst({ where: { slug, status: 'PUBLISHED', deletedAt: null }, select: { slug: true, title: true, excerpt: true, content: true, coverUrl: true, topic: true, publishedAt: true, updatedAt: true } });
    if (!p) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Không tìm thấy bài viết' });
    return p;
  }
}
