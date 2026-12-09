import { Global, Module } from '@nestjs/common';
import { SettingsService } from './settings.service.js';
import { SettingsAdminController, SettingsStoreController } from './settings.controller.js';

@Global()
@Module({ providers: [SettingsService], controllers: [SettingsAdminController, SettingsStoreController], exports: [SettingsService] })
export class SettingsModule {}
