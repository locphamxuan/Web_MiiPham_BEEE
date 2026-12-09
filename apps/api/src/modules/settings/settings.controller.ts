import { BadRequestException, Body, Controller, Get, Header, Param, Put, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Permission } from '@b2b/shared';
import { StaffAuthGuard } from '../../common/guards/staff-auth.guard.js';
import { RequirePermissions } from '../../common/decorators/auth.decorators.js';
import { SETTING_SCHEMAS, SettingKey, SettingsService } from './settings.service.js';
import { ZodPipe } from '../../common/pipes/zod.pipe.js';
import { z } from 'zod';

@ApiTags('admin/settings')
@Controller('admin/settings')
@UseGuards(StaffAuthGuard)
export class SettingsAdminController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  @RequirePermissions(Permission.DashboardView)
  all() {
    return this.settings.all();
  }

  @Put(':key')
  @RequirePermissions(Permission.SettingsWrite)
  set(@Param('key') key: string, @Body() body: unknown) {
    if (!(key in SETTING_SCHEMAS)) throw new BadRequestException({ code: 'UNKNOWN_SETTING', message: 'Cài đặt không tồn tại' });
    const value = new ZodPipe(SETTING_SCHEMAS[key as SettingKey] as z.ZodType).transform(body);
    return this.settings.set(key as SettingKey, value);
  }
}

@ApiTags('store/settings')
@Controller('store/settings')
export class SettingsStoreController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  @Header('Cache-Control', 'public, max-age=60')
  publicSettings() {
    return this.settings.publicSettings();
  }
}
