import { BadRequestException, Injectable, NotFoundException, ServiceUnavailableException, UnprocessableEntityException } from '@nestjs/common';
import { z } from 'zod';
import { formatVnd } from '@b2b/shared';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { env } from '../../config/env.js';
import { AiProvider, AiRefusedError } from './ai-provider.js';

export const productCopySchema = z.object({
  shortDescription: z.string().describe('1–2 câu, tối đa 300 ký tự'),
  descriptionHtml: z.string().describe('Mô tả chi tiết dạng HTML đơn giản: <p>, <ul>, <li>, <strong>, <h3>'),
  seoTitle: z.string().describe('Tối đa 65 ký tự'),
  seoDescription: z.string().describe('Tối đa 160 ký tự'),
});
export type ProductCopy = z.infer<typeof productCopySchema>;

export const captionSetSchema = z.object({
  variants: z.array(
    z.object({
      caption: z.string().describe('Nội dung bài đăng, không gồm hashtag'),
      hashtags: z.array(z.string()).describe('3–8 hashtag, không có dấu #'),
      cta: z.string().describe('Lời kêu gọi hành động ngắn'),
    }),
  ),
});
export type CaptionSet = z.infer<typeof captionSetSchema>;

export const adProposalSchema = z.object({
  campaignName: z.string().describe('Tên chiến dịch nội bộ, ngắn gọn'),
  primaryText: z.string().describe('Nội dung chính của quảng cáo, 40–120 từ'),
  headline: z.string().describe('Tiêu đề, tối đa 40 ký tự'),
  description: z.string().describe('Mô tả phụ dưới tiêu đề, tối đa 30 ký tự'),
  callToAction: z.enum(['SHOP_NOW', 'LEARN_MORE', 'CONTACT_US', 'GET_QUOTE', 'ORDER_NOW']),
  ageMin: z.number().int().describe('Tuổi nhỏ nhất của nhóm khách mục tiêu, từ 18'),
  ageMax: z.number().int().describe('Tuổi lớn nhất của nhóm khách mục tiêu, tối đa 65'),
  genders: z.enum(['ALL', 'MALE', 'FEMALE']),
  interests: z.array(z.string()).describe('3–8 sở thích/nhóm đối tượng gợi ý, ví dụ "Kinh doanh mỹ phẩm", "Spa"'),
  suggestedDailyBudget: z.number().int().describe('Ngân sách/ngày đề xuất (VND), không vượt ngân sách tối đa được cho'),
  rationale: z.string().describe('Giải thích ngắn vì sao chọn nội dung, đối tượng và ngân sách này'),
});
export type AdProposal = z.infer<typeof adProposalSchema>;

const AD_OBJECTIVE_GUIDE: Record<'AWARENESS' | 'TRAFFIC' | 'ENGAGEMENT', string> = {
  AWARENESS: 'Mục tiêu: tiếp cận nhiều chủ shop/đại lý nhất có thể để họ biết đến nguồn hàng.',
  TRAFFIC: 'Mục tiêu: đưa người xem bấm vào trang sản phẩm trên website để xem giá và đặt hàng/nhận báo giá sỉ.',
  ENGAGEMENT: 'Mục tiêu: tăng tương tác (bình luận hỏi giá, chia sẻ) với bài quảng cáo.',
};

const CHANNEL_GUIDE: Record<'FACEBOOK' | 'INSTAGRAM' | 'ZALO_OA', string> = {
  FACEBOOK: 'Facebook Page: 80–200 từ, có thể xuống dòng, emoji vừa phải, có link sản phẩm.',
  INSTAGRAM: 'Instagram: câu mở đầu thu hút, 50–150 từ, emoji vừa phải, link không bấm được nên hướng dẫn "link ở bio".',
  ZALO_OA: 'Zalo OA: giọng trang trọng hơn, 60–150 từ, thông tin rõ ràng về giá lẻ, giá sỉ và cách liên hệ.',
};

@Injectable()
export class AiContentService {
  constructor(private readonly prisma: PrismaService, private readonly ai: AiProvider, private readonly audit: AuditService) {}

  private async loadContext(productId: string) {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, deletedAt: null },
      include: {
        brand: true,
        category: true,
        attributes: true,
        variants: { where: { deletedAt: null, isActive: true }, include: { priceTiers: true }, orderBy: { sortOrder: 'asc' } },
      },
    });
    if (!product) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Không tìm thấy sản phẩm' });
    const voice = await this.prisma.brandVoice.findFirst({ where: { isDefault: true } });
    const company = await this.prisma.setting.findUnique({ where: { key: 'company' } });
    return { product, voice, companyName: (company?.value as { name?: string } | null)?.name ?? '' };
  }

  /** Only business-approved data goes to the model (no cost prices, suppliers or customer data). */
  private productFacts(ctx: Awaited<ReturnType<AiContentService['loadContext']>>) {
    const p = ctx.product;
    const variants = p.variants.map((v) => {
      const tiers = v.priceTiers.sort((a, b) => a.minQty - b.minQty).map((t) => `từ ${t.minQty}: ${formatVnd(t.unitPrice)}`).join(', ');
      const priceText = v.basePrice == null ? 'liên hệ báo giá' : 'giá bán lẻ ' + formatVnd(v.basePrice) + '/' + v.unit;
      const tierText = tiers ? ', giá sỉ: ' + tiers : '';
      return `- ${v.name} (SKU ${v.sku}): ${priceText}${tierText}`;
    });
    const brandOrigin = p.brand?.origin ? ` (${p.brand.origin})` : '';
    return [
      `Tên sản phẩm: ${p.name}`,
      `Danh mục: ${p.category.name}`,
      p.brand ? `Thương hiệu: ${p.brand.name}${brandOrigin}` : '',
      p.origin ? `Xuất xứ: ${p.origin}` : '',
      p.shortDescription ? `Mô tả ngắn hiện có: ${p.shortDescription}` : '',
      p.description ? `Mô tả hiện có (HTML): ${p.description.slice(0, 4000)}` : '',
      p.ingredients ? `Thành phần: ${p.ingredients.slice(0, 2000)}` : '',
      p.usage ? `Hướng dẫn sử dụng: ${p.usage.slice(0, 2000)}` : '',
      p.attributes.length ? `Thuộc tính: ${p.attributes.map((a) => a.name + ': ' + a.value).join('; ')}` : '',
      `Công dụng ĐÃ ĐƯỢC DOANH NGHIỆP XÁC NHẬN (chỉ được dùng các ý này): ${p.confirmedClaims.length ? p.confirmedClaims.join('; ') : '(chưa có – KHÔNG được nêu công dụng cụ thể)'}`,
      `Phân loại và giá:\n${variants.join('\n')}`,
      `Link sản phẩm: ${env().WEB_URL}/san-pham/${p.slug}`,
    ]
      .filter(Boolean)
      .join('\n');
  }

  private systemPrompt(ctx: Awaited<ReturnType<AiContentService['loadContext']>>) {
    const v = ctx.voice;
    return [
      `Bạn là chuyên viên nội dung cho ${ctx.companyName || 'một nhà phân phối mỹ phẩm và sản phẩm sức khoẻ'} – bán lẻ và bán sỉ mỹ phẩm, thực phẩm chức năng, sâm Hàn Quốc tại Việt Nam.`,
      'Viết bằng tiếng Việt có dấu, tự nhiên, đúng chính tả.',
      v ? `Giọng điệu: ${v.tone}. Đối tượng: ${v.audience}.` : 'Giọng điệu: chuyên nghiệp, thân thiện. Đối tượng: người tiêu dùng, chủ shop và đại lý.',
      v?.rules ? `Quy tắc thương hiệu: ${v.rules}` : '',
      'Quy định bắt buộc về quảng cáo mỹ phẩm và thực phẩm chức năng:',
      '- Chỉ nêu công dụng nằm trong danh sách "đã được doanh nghiệp xác nhận". Không suy diễn thêm công dụng.',
      '- Không dùng từ ngữ mang tính điều trị/y khoa (chữa, trị, điều trị, đặc trị, khỏi bệnh), không cam kết kết quả tuyệt đối, không so sánh hạ thấp sản phẩm khác.',
      '- Với thực phẩm chức năng và sản phẩm từ sâm: luôn ghi câu "Thực phẩm này không phải là thuốc, không có tác dụng thay thế thuốc chữa bệnh".',
      '- Không bịa giá, chương trình khuyến mãi, chứng nhận hay số liệu không có trong dữ liệu.',
      v?.bannedPhrases.length ? `- Tuyệt đối không dùng các cụm từ: ${v.bannedPhrases.join(', ')}.` : '',
      'Khách có thể mua lẻ từ 1 sản phẩm hoặc mua sỉ theo bậc giá: nêu nguồn hàng, quy cách, giá và cách đặt hàng.',
    ]
      .filter(Boolean)
      .join('\n');
  }

  /** Banned phrase / medical wording scan – flagged for the human reviewer (never auto-fixed silently). */
  checkCompliance(text: string, banned: string[]): string[] {
    const lower = text.toLowerCase();
    const medical = ['điều trị', 'đặc trị', 'chữa khỏi', 'trị dứt', 'khỏi bệnh', 'cam kết 100%'];
    return [...new Set([...banned, ...medical])].filter((w) => w && lower.includes(w.toLowerCase()));
  }

  private assertReady() {
    if (!this.ai.isConfigured()) throw new ServiceUnavailableException({ code: 'AI_NOT_CONFIGURED', message: 'Chưa cấu hình dịch vụ AI' });
  }

  private async run<T>(kind: 'PRODUCT_DESCRIPTION' | 'SOCIAL_CAPTION' | 'AD_CAMPAIGN', productId: string, staffId: string, system: string, prompt: string, schema: z.ZodType<T>, input: object) {
    this.assertReady();
    try {
      const result = await this.ai.generateStructured({ system, prompt, schema });
      const gen = await this.prisma.aiGeneration.create({
        data: {
          kind,
          provider: result.provider,
          model: result.model,
          prompt: `${system}\n---\n${prompt}`,
          input: input as object,
          output: JSON.stringify(result.data),
          tokensIn: result.tokensIn,
          tokensOut: result.tokensOut,
          productId,
          createdById: staffId,
        },
      });
      await this.audit.log({ action: 'ai.generate', entityType: 'AiGeneration', entityId: gen.id, after: { kind, productId, model: result.model } });
      return { generationId: gen.id, data: result.data };
    } catch (err) {
      if (err instanceof AiRefusedError) throw new UnprocessableEntityException({ code: 'AI_REFUSED', message: err.message, category: err.category });
      throw err;
    }
  }

  /** Draft copy for a product. It is NOT applied automatically – staff review and save it (BR-11). */
  async productCopy(productId: string, staffId: string, instructions?: string) {
    const ctx = await this.loadContext(productId);
    const prompt = [
      'Viết lại nội dung giới thiệu sản phẩm cho trang bán sỉ dựa trên dữ liệu sau:',
      this.productFacts(ctx),
      instructions ? `Yêu cầu thêm của người dùng: ${instructions}` : '',
    ].join('\n\n');
    const res = await this.run('PRODUCT_DESCRIPTION', productId, staffId, this.systemPrompt(ctx), prompt, productCopySchema, { instructions });
    const text = Object.values(res.data).join(' ');
    return { ...res, warnings: this.checkCompliance(text, ctx.voice?.bannedPhrases ?? []) };
  }

  /** Caption variants for a channel. */
  async captions(productId: string, staffId: string, opts: { channel: 'FACEBOOK' | 'INSTAGRAM' | 'ZALO_OA'; goal?: string; count: number; instructions?: string }) {
    const ctx = await this.loadContext(productId);
    if (ctx.product.status !== 'PUBLISHED') {
      throw new BadRequestException({ code: 'PRODUCT_NOT_PUBLISHED', message: 'Chỉ tạo bài đăng cho sản phẩm đang được công khai' });
    }
    const prompt = [
      `Viết ${opts.count} phương án bài đăng khác nhau cho kênh ${opts.channel}.`,
      CHANNEL_GUIDE[opts.channel],
      opts.goal ? `Mục tiêu bài đăng: ${opts.goal}` : 'Mục tiêu: thu hút chủ shop gửi yêu cầu báo giá hoặc đặt hàng sỉ.',
      'Dữ liệu sản phẩm:',
      this.productFacts(ctx),
      opts.instructions ? `Yêu cầu thêm: ${opts.instructions}` : '',
    ].join('\n\n');
    const res = await this.run('SOCIAL_CAPTION', productId, staffId, this.systemPrompt(ctx), prompt, captionSetSchema, opts);
    const banned = ctx.voice?.bannedPhrases ?? [];
    return {
      ...res,
      variants: res.data.variants.slice(0, opts.count).map((v) => ({ ...v, warnings: this.checkCompliance(`${v.caption} ${v.cta}`, banned) })),
    };
  }

  /** Ad proposal (copy, audience, budget). Only a suggestion: a person with ads.approve must approve and launch it. */
  async adProposal(productId: string, staffId: string, opts: { objective: 'AWARENESS' | 'TRAFFIC' | 'ENGAGEMENT'; maxDailyBudget: number; durationDays: number; instructions?: string }) {
    const ctx = await this.loadContext(productId);
    if (ctx.product.status !== 'PUBLISHED') {
      throw new BadRequestException({ code: 'PRODUCT_NOT_PUBLISHED', message: 'Chỉ chạy quảng cáo cho sản phẩm đang được công khai' });
    }
    const prompt = [
      'Đề xuất một mẫu quảng cáo Facebook/Instagram (Meta Ads) cho sản phẩm sau, nhắm tới người mua sỉ (chủ shop, spa, salon, đại lý) tại Việt Nam.',
      AD_OBJECTIVE_GUIDE[opts.objective],
      `Ngân sách tối đa doanh nghiệp cho phép: ${formatVnd(opts.maxDailyBudget)}/ngày trong ${opts.durationDays} ngày. Đề xuất ngân sách/ngày KHÔNG vượt mức này; nếu mức nhỏ hơn đủ hiệu quả thì đề xuất nhỏ hơn.`,
      'Tuân thủ chính sách quảng cáo của Meta: không nhắm theo đặc điểm cá nhân nhạy cảm, không nội dung trước–sau, không cam kết kết quả.',
      'Dữ liệu sản phẩm:',
      this.productFacts(ctx),
      opts.instructions ? `Yêu cầu thêm: ${opts.instructions}` : '',
    ].join('\n\n');
    const res = await this.run('AD_CAMPAIGN', productId, staffId, this.systemPrompt(ctx), prompt, adProposalSchema, opts);
    const d = res.data;
    // Never trust the model with money or ranges: clamp to what the business allowed.
    const ageMin = Math.min(Math.max(d.ageMin, 18), 65);
    const data: AdProposal = {
      ...d,
      ageMin,
      ageMax: Math.min(Math.max(d.ageMax, ageMin), 65),
      suggestedDailyBudget: Math.min(Math.max(d.suggestedDailyBudget, 1), opts.maxDailyBudget),
      interests: d.interests.slice(0, 15),
    };
    const text = [d.primaryText, d.headline, d.description].join(' ');
    return { generationId: res.generationId, data, product: ctx.product, warnings: this.checkCompliance(text, ctx.voice?.bannedPhrases ?? []) };
  }
}
