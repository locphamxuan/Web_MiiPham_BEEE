import { Module } from '@nestjs/common';
import { AiProvider } from '../ai/ai-provider.js';
import { AnthropicProvider } from '../ai/anthropic.provider.js';
import { GeminiProvider } from '../ai/gemini.provider.js';
import { env } from '../../config/env.js';
import { AiContentService } from '../ai/ai-content.service.js';
import { FacebookPublisher, InstagramPublisher, ZaloOaPublisher } from './publishers.js';
import { SocialService } from './social.service.js';
import { SocialController } from './social.controller.js';
import { CronController } from './cron.controller.js';

@Module({
  providers: [
    // AI vendor chosen by AI_PROVIDER; add new vendors by implementing AiProvider.
    { provide: AiProvider, useClass: env().AI_PROVIDER === 'gemini' ? GeminiProvider : AnthropicProvider },
    AiContentService,
    FacebookPublisher,
    InstagramPublisher,
    ZaloOaPublisher,
    SocialService,
  ],
  controllers: [SocialController, CronController],
})
export class SocialModule {}
