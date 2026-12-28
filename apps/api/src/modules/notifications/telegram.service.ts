import { BadGatewayException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { env } from '../../config/env.js';
import { SettingsService } from '../settings/settings.service.js';

const TIMEOUT_MS = 8_000;

interface TelegramChat {
  id: number;
  type: string;
  title?: string;
  first_name?: string;
  last_name?: string;
  username?: string;
}
type TelegramUpdate = Partial<Record<'message' | 'channel_post' | 'my_chat_member', { chat: TelegramChat }>>;

/** Staff notifications through a Telegram bot. The token is a server secret (env); who receives them is a setting. */
@Injectable()
export class TelegramService {
  private readonly logger = new Logger(TelegramService.name);

  constructor(private readonly settings: SettingsService) {}

  isConfigured() {
    return !!env().TELEGRAM_BOT_TOKEN;
  }

  /** Never throws: a Telegram outage must not affect orders. */
  async notify(html: string): Promise<void> {
    if (!this.isConfigured()) return;
    try {
      const chatIds = (await this.settings.get('telegramChatIds')) ?? [];
      const results = await Promise.allSettled(chatIds.map((id) => this.sendMessage(id, html)));
      for (const r of results) if (r.status === 'rejected') this.logger.warn(`Telegram notification failed: ${String(r.reason)}`);
    } catch (err) {
      this.logger.warn(`Telegram notification failed: ${String(err)}`);
    }
  }

  async sendMessage(chatId: string, html: string) {
    await this.call('sendMessage', { chat_id: chatId, text: html, parse_mode: 'HTML', link_preview_options: { is_disabled: true } });
  }

  async status() {
    if (!this.isConfigured()) return { configured: false, username: null };
    const me = await this.call<{ username: string }>('getMe');
    return { configured: true, username: me.username };
  }

  /** Chats that wrote to the bot in the last 24h, so the owner can pick a recipient without looking up ids. */
  async recentChats() {
    const updates = await this.call<TelegramUpdate[]>('getUpdates', { limit: 100 });
    const chats = new Map<string, { id: string; name: string; type: string }>();
    for (const u of updates) {
      const chat = (u.message ?? u.channel_post ?? u.my_chat_member)?.chat;
      if (!chat) continue;
      const name = chat.title ?? [chat.first_name, chat.last_name].filter(Boolean).join(' ');
      chats.set(String(chat.id), { id: String(chat.id), name: name || chat.username || String(chat.id), type: chat.type });
    }
    return [...chats.values()];
  }

  /** Errors carry Telegram's description only – the request URL contains the bot token and must never be logged. */
  private async call<T>(method: string, body: object = {}): Promise<T> {
    const token = env().TELEGRAM_BOT_TOKEN;
    if (!token) throw new ServiceUnavailableException({ code: 'TELEGRAM_NOT_CONFIGURED', message: 'Chưa cấu hình TELEGRAM_BOT_TOKEN trên máy chủ' });
    let payload: { ok: boolean; result: T; description?: string };
    try {
      const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      payload = (await res.json()) as typeof payload;
    } catch {
      throw new BadGatewayException({ code: 'TELEGRAM_UNREACHABLE', message: 'Không kết nối được Telegram, vui lòng thử lại' });
    }
    if (!payload.ok) throw new BadGatewayException({ code: 'TELEGRAM_ERROR', message: `Telegram từ chối: ${payload.description ?? 'lỗi không rõ'}` });
    return payload.result;
  }
}
