import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module.js';
import { AdsCronController, AdsController } from './ads.controller.js';
import { AdsService } from './ads.service.js';
import { MetaAdsClient } from './meta-ads.client.js';

@Module({
  imports: [AiModule],
  providers: [AdsService, MetaAdsClient],
  controllers: [AdsController, AdsCronController],
})
export class AdsModule {}
