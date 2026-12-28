import { Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Permission } from '@b2b/shared';
import { StaffAuthGuard } from '../../common/guards/staff-auth.guard.js';
import { RequirePermissions } from '../../common/decorators/auth.decorators.js';
import { ZBody } from '../../common/pipes/zod.pipe.js';
import { telegramChatId } from '../settings/settings.service.js';
import { TelegramService } from './telegram.service.js';
import { vnTime } from './telegram-messages.js';

const testSchema = z.object({ chatId: telegramChatId });

@ApiTags('admin/telegram')
@Controller('admin/telegram')
@UseGuards(StaffAuthGuard)
@RequirePermissions(Permission.SettingsWrite)
export class TelegramController {
  constructor(private readonly telegram: TelegramService) {}

  @Get()
  status() {
    return this.telegram.status();
  }

  @Get('chats')
  chats() {
    return this.telegram.recentChats();
  }

  @Post('test')
  @HttpCode(200)
  async test(@ZBody(testSchema) body: z.infer<typeof testSchema>) {
    await this.telegram.sendMessage(body.chatId, `🔔 Bot đã kết nối. Đơn hàng mới sẽ được báo tại đây.\n${vnTime(new Date())}`);
    return { ok: true };
  }
}
