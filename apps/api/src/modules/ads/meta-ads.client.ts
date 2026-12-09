import { Injectable, Logger } from '@nestjs/common';
import { graph } from '../social/publishers.js';

export interface AdLaunchInput {
  adAccountId: string; // without act_
  pageId: string;
  accessToken: string;
  name: string;
  objective: 'AWARENESS' | 'TRAFFIC' | 'ENGAGEMENT';
  dailyBudget: number; // VND (Meta currency offset for VND is 1, i.e. no minor unit)
  startAt: Date;
  endAt: Date;
  targeting: { ageMin: number; ageMax: number; genders: 'ALL' | 'MALE' | 'FEMALE' };
  primaryText: string;
  headline: string;
  description?: string | null;
  callToAction: string;
  imageUrl?: string | null;
  link: string;
}

export interface AdLaunchResult {
  campaignId: string;
  adSetId: string;
  adId: string;
}

const OBJECTIVE: Record<AdLaunchInput['objective'], { objective: string; optimization: string }> = {
  AWARENESS: { objective: 'OUTCOME_AWARENESS', optimization: 'REACH' },
  TRAFFIC: { objective: 'OUTCOME_TRAFFIC', optimization: 'LINK_CLICKS' },
  ENGAGEMENT: { objective: 'OUTCOME_ENGAGEMENT', optimization: 'POST_ENGAGEMENT' },
};
const GENDERS = { ALL: undefined, MALE: [1], FEMALE: [2] } as const;

/**
 * Thin Meta Marketing API client. Everything is created PAUSED and only switched to ACTIVE at the very end,
 * so a failure half-way never leaves a spending campaign behind (partial objects are deleted best-effort).
 */
@Injectable()
export class MetaAdsClient {
  private readonly logger = new Logger(MetaAdsClient.name);

  async launch(i: AdLaunchInput): Promise<AdLaunchResult> {
    const act = `act_${i.adAccountId}`;
    const token = i.accessToken;
    const o = OBJECTIVE[i.objective];
    const campaign = await graph(`${act}/campaigns`, {
      name: i.name,
      objective: o.objective,
      status: 'PAUSED',
      special_ad_categories: '[]',
      is_adset_budget_sharing_enabled: 'false',
      access_token: token,
    });
    const campaignId = String(campaign.id);
    try {
      const adSet = await graph(`${act}/adsets`, {
        name: `${i.name} – nhóm quảng cáo`,
        campaign_id: campaignId,
        daily_budget: String(Math.round(i.dailyBudget)),
        billing_event: 'IMPRESSIONS',
        optimization_goal: o.optimization,
        bid_strategy: 'LOWEST_COST_WITHOUT_CAP',
        start_time: i.startAt.toISOString(),
        end_time: i.endAt.toISOString(),
        targeting: JSON.stringify({
          geo_locations: { countries: ['VN'] },
          age_min: i.targeting.ageMin,
          age_max: i.targeting.ageMax,
          ...(GENDERS[i.targeting.genders] ? { genders: GENDERS[i.targeting.genders] } : {}),
          targeting_automation: { advantage_audience: 1 },
        }),
        status: 'PAUSED',
        access_token: token,
      });
      const creative = await graph(`${act}/adcreatives`, {
        name: `${i.name} – mẫu quảng cáo`,
        object_story_spec: JSON.stringify({
          page_id: i.pageId,
          link_data: {
            link: i.link,
            message: i.primaryText,
            name: i.headline,
            ...(i.description ? { description: i.description } : {}),
            ...(i.imageUrl ? { picture: i.imageUrl } : {}),
            call_to_action: { type: i.callToAction, value: { link: i.link } },
          },
        }),
        access_token: token,
      });
      const ad = await graph(`${act}/ads`, {
        name: i.name,
        adset_id: String(adSet.id),
        creative: JSON.stringify({ creative_id: String(creative.id) }),
        status: 'ACTIVE',
        access_token: token,
      });
      await graph(String(adSet.id), { status: 'ACTIVE', access_token: token });
      await graph(campaignId, { status: 'ACTIVE', access_token: token });
      return { campaignId, adSetId: String(adSet.id), adId: String(ad.id) };
    } catch (err) {
      await graph(campaignId, { status: 'DELETED', access_token: token }).catch((e) => this.logger.warn({ err: String(e), campaignId }, 'cleanup failed'));
      throw err;
    }
  }

  async setStatus(campaignId: string, status: 'ACTIVE' | 'PAUSED', accessToken: string) {
    await graph(campaignId, { status, access_token: accessToken });
  }

  /** Lifetime insights of a campaign (spend in VND). */
  async insights(campaignId: string, accessToken: string): Promise<Record<string, number> | null> {
    const res = await graph(`${campaignId}/insights`, { fields: 'impressions,reach,clicks,spend,ctr,cpc', date_preset: 'maximum', access_token: accessToken }, 'GET');
    const row = (res.data as Record<string, string>[] | undefined)?.[0];
    if (!row) return null;
    const num = (k: string) => Number(row[k] ?? 0) || 0;
    return { impressions: num('impressions'), reach: num('reach'), clicks: num('clicks'), spend: Math.round(num('spend')), ctr: num('ctr'), cpc: Math.round(num('cpc')) };
  }
}
