import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module.js';
import { FacebookPublisher, InstagramPublisher, ZaloOaPublisher } from './publishers.js';
import { SocialService } from './social.service.js';
import { SocialController } from './social.controller.js';
import { CronController } from './cron.controller.js';

@Module({
  imports: [AiModule],
  providers: [FacebookPublisher, InstagramPublisher, ZaloOaPublisher, SocialService],
  controllers: [SocialController, CronController],
})
export class SocialModule {}
