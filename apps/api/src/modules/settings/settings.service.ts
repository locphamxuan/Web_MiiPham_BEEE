import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';

/** Telegram chat id: positive for people, negative for groups and channels. */
export const telegramChatId = z.string().trim().regex(/^-?\d{5,20}$/, 'Chat ID chỉ gồm chữ số (nhóm có dấu trừ ở đầu)');

export const SETTING_SCHEMAS = {
  company: z.object({
    name: z.string().trim().min(1).max(200),
    phone: z.string().trim().max(30).default(''),
    email: z.string().trim().max(200).default(''),
    address: z.string().trim().max(300).default(''),
    taxCode: z.string().trim().max(20).default(''),
  }),
  bank: z.object({
    bankBin: z.string().trim().regex(/^\d{6}$/, 'Mã BIN ngân hàng gồm 6 chữ số'),
    bankName: z.string().trim().max(100),
    accountNo: z.string().trim().regex(/^[0-9A-Za-z]{4,30}$/),
    accountName: z.string().trim().max(100),
  }),
  orderNotifyEmails: z.array(z.string().trim().email()).max(10),
  telegramChatIds: z.array(telegramChatId).max(10),
  social: z.object({
    facebook: z.string().trim().max(300).default(''),
    instagram: z.string().trim().max(300).default(''),
    zalo: z.string().trim().max(300).default(''),
  }),
} as const;

export type SettingKey = keyof typeof SETTING_SCHEMAS;
export type SettingValue<K extends SettingKey> = z.infer<(typeof SETTING_SCHEMAS)[K]>;

/** Keys safe to expose on the storefront. */
export const PUBLIC_SETTING_KEYS: SettingKey[] = ['company', 'social'];

@Injectable()
export class SettingsService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  async get<K extends SettingKey>(key: K): Promise<SettingValue<K> | null> {
    const row = await this.prisma.setting.findUnique({ where: { key } });
    if (!row) return null;
    const parsed = SETTING_SCHEMAS[key].safeParse(row.value);
    return parsed.success ? (parsed.data as SettingValue<K>) : null;
  }

  /** Account customers transfer to; null while it is missing or still the all-zero sample, so no one pays a fake account. */
  async bankAccount(): Promise<SettingValue<'bank'> | null> {
    const bank = await this.get('bank');
    return bank && !/^0+$/.test(bank.accountNo) ? bank : null;
  }

  async all() {
    const rows = await this.prisma.setting.findMany();
    return Object.fromEntries(rows.map((r) => [r.key, r.value]));
  }

  async publicSettings() {
    const rows = await this.prisma.setting.findMany({ where: { key: { in: PUBLIC_SETTING_KEYS } } });
    return Object.fromEntries(rows.map((r) => [r.key, r.value]));
  }

  async set<K extends SettingKey>(key: K, value: unknown) {
    const parsed = SETTING_SCHEMAS[key].parse(value) as object;
    const before = await this.prisma.setting.findUnique({ where: { key } });
    const row = await this.prisma.setting.upsert({ where: { key }, create: { key, value: parsed }, update: { value: parsed } });
    await this.audit.log({ action: 'settings.update', entityType: 'Setting', entityId: key, before: before?.value, after: parsed });
    return row.value;
  }
}
