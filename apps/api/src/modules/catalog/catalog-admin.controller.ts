import { Controller, Delete, Get, HttpCode, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Permission } from '@b2b/shared';
import { StaffAuthGuard } from '../../common/guards/staff-auth.guard.js';
import { CurrentStaff, RequirePermissions, StaffPrincipal } from '../../common/decorators/auth.decorators.js';
import { ApiZodBody, toPatch, ZBody, ZQuery } from '../../common/pipes/zod.pipe.js';
import { CatalogAdminService } from './catalog-admin.service.js';
import {
  adminProductQuery, brandSchema, categorySchema, createProductSchema, productStatusSchema, updateProductSchema, variantSchema,
} from './catalog.schemas.js';

@ApiTags('admin/catalog')
@Controller('admin')
@UseGuards(StaffAuthGuard)
export class CatalogAdminController {
  constructor(private readonly catalog: CatalogAdminService) {}

  // Categories
  @Get('categories')
  @RequirePermissions(Permission.CatalogRead)
  categories() {
    return this.catalog.listCategories();
  }

  @Post('categories')
  @RequirePermissions(Permission.CatalogWrite)
  @ApiZodBody(categorySchema)
  createCategory(@ZBody(categorySchema) body: z.infer<typeof categorySchema>) {
    return this.catalog.createCategory(body);
  }

  @Patch('categories/:id')
  @RequirePermissions(Permission.CatalogWrite)
  updateCategory(@Param('id') id: string, @ZBody(toPatch(categorySchema)) body: Partial<z.infer<typeof categorySchema>>) {
    return this.catalog.updateCategory(id, body);
  }

  @Delete('categories/:id')
  @HttpCode(204)
  @RequirePermissions(Permission.CatalogWrite)
  deleteCategory(@Param('id') id: string) {
    return this.catalog.deleteCategory(id);
  }

  // Brands
  @Get('brands')
  @RequirePermissions(Permission.CatalogRead)
  brands() {
    return this.catalog.listBrands();
  }

  @Post('brands')
  @RequirePermissions(Permission.CatalogWrite)
  @ApiZodBody(brandSchema)
  createBrand(@ZBody(brandSchema) body: z.infer<typeof brandSchema>) {
    return this.catalog.createBrand(body);
  }

  @Patch('brands/:id')
  @RequirePermissions(Permission.CatalogWrite)
  updateBrand(@Param('id') id: string, @ZBody(toPatch(brandSchema)) body: Partial<z.infer<typeof brandSchema>>) {
    return this.catalog.updateBrand(id, body);
  }

  @Delete('brands/:id')
  @HttpCode(204)
  @RequirePermissions(Permission.CatalogWrite)
  deleteBrand(@Param('id') id: string) {
    return this.catalog.deleteBrand(id);
  }

  // Products
  @Get('products')
  @RequirePermissions(Permission.CatalogRead)
  products(@ZQuery(adminProductQuery) q: z.infer<typeof adminProductQuery>) {
    return this.catalog.listProducts(q);
  }

  @Get('products/:id')
  @RequirePermissions(Permission.CatalogRead)
  product(@Param('id') id: string, @CurrentStaff() staff: StaffPrincipal) {
    return this.catalog.getProduct(id, staff.permissions.includes(Permission.CostView));
  }

  @Post('products')
  @RequirePermissions(Permission.CatalogWrite, Permission.PricingWrite)
  @ApiZodBody(createProductSchema)
  createProduct(@ZBody(createProductSchema) body: z.infer<typeof createProductSchema>) {
    return this.catalog.createProduct(body);
  }

  @Patch('products/:id')
  @RequirePermissions(Permission.CatalogWrite)
  @ApiZodBody(updateProductSchema)
  updateProduct(@Param('id') id: string, @ZBody(updateProductSchema) body: z.infer<typeof updateProductSchema>) {
    return this.catalog.updateProduct(id, body);
  }

  @Post('products/:id/status')
  @HttpCode(200)
  @RequirePermissions(Permission.CatalogPublish)
  @ApiZodBody(productStatusSchema)
  changeStatus(@Param('id') id: string, @ZBody(productStatusSchema) body: z.infer<typeof productStatusSchema>) {
    return this.catalog.changeStatus(id, body.status);
  }

  @Delete('products/:id')
  @HttpCode(204)
  @RequirePermissions(Permission.CatalogWrite)
  deleteProduct(@Param('id') id: string) {
    return this.catalog.deleteProduct(id);
  }

  // Variants (price fields require pricing permission)
  @Post('products/:id/variants')
  @RequirePermissions(Permission.CatalogWrite, Permission.PricingWrite)
  @ApiZodBody(variantSchema)
  addVariant(@Param('id') id: string, @ZBody(variantSchema) body: z.infer<typeof variantSchema>) {
    return this.catalog.addVariant(id, body);
  }

  @Patch('variants/:id')
  @RequirePermissions(Permission.CatalogWrite, Permission.PricingWrite)
  updateVariant(@Param('id') id: string, @ZBody(toPatch(variantSchema)) body: Partial<z.infer<typeof variantSchema>>) {
    return this.catalog.updateVariant(id, body);
  }

  @Delete('variants/:id')
  @HttpCode(204)
  @RequirePermissions(Permission.CatalogWrite)
  deleteVariant(@Param('id') id: string) {
    return this.catalog.deleteVariant(id);
  }
}
