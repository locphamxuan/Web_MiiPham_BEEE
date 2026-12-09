import { Module } from '@nestjs/common';
import { CmsAdminController, CmsStoreController } from './cms.controller.js';

@Module({ controllers: [CmsAdminController, CmsStoreController] })
export class CmsModule {}
