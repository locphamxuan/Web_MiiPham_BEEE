import { Module } from '@nestjs/common';
import { env } from '../../config/env.js';
import { AiProvider } from './ai-provider.js';
import { AnthropicProvider } from './anthropic.provider.js';
import { GeminiProvider } from './gemini.provider.js';
import { AiContentService } from './ai-content.service.js';

@Module({
  providers: [
    // AI vendor chosen by AI_PROVIDER; add new vendors by implementing AiProvider.
    { provide: AiProvider, useClass: env().AI_PROVIDER === 'gemini' ? GeminiProvider : AnthropicProvider },
    AiContentService,
  ],
  exports: [AiContentService],
})
export class AiModule {}
