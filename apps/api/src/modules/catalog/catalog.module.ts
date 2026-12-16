import { Module } from '@nestjs/common';
import { CatalogAdminService } from './catalog-admin.service.js';
import { CatalogAdminController } from './catalog-admin.controller.js';
import { CatalogStoreService } from './catalog-store.service.js';
import { CatalogStoreController } from './catalog-store.controller.js';

@Module({
  providers: [CatalogAdminService, CatalogStoreService],
  controllers: [CatalogAdminController, CatalogStoreController],
  exports: [CatalogAdminService, CatalogStoreService],
})
export class CatalogModule {}
