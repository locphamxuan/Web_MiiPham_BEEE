import { Module } from '@nestjs/common';
import { AiProvider } from '../ai/ai-provider.js';
import { AnthropicProvider } from '../ai/anthropic.provider.js';
import { AiContentService } from '../ai/ai-content.service.js';
import { FacebookPublisher, InstagramPublisher, ZaloOaPublisher } from './publishers.js';
import { SocialService } from './social.service.js';
import { SocialController } from './social.controller.js';
import { CronController } from './cron.controller.js';

@Module({
  providers: [
    { provide: AiProvider, useClass: AnthropicProvider }, // swap the AI vendor here
    AiContentService,
    FacebookPublisher,
    InstagramPublisher,
    ZaloOaPublisher,
    SocialService,
  ],
  controllers: [SocialController, CronController],
})
export class SocialModule {}
