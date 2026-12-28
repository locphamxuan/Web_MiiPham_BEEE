import { Global, Module } from '@nestjs/common';
import { MailService } from './mail.service.js';
import { StaffNotifier } from './staff-notifier.service.js';
import { TelegramController } from './telegram.controller.js';
import { TelegramService } from './telegram.service.js';

@Global()
@Module({ providers: [MailService, TelegramService, StaffNotifier], controllers: [TelegramController], exports: [MailService, StaffNotifier] })
export class NotificationsModule {}
