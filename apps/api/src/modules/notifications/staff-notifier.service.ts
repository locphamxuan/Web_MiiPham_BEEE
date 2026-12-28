import { Injectable } from '@nestjs/common';
import { env } from '../../config/env.js';
import { SettingsService } from '../settings/settings.service.js';
import { MailService } from './mail.service.js';
import { NotifiedOrder, NotifiedPayment, NotifiedRfq, telegramMessages } from './telegram-messages.js';
import { TelegramService } from './telegram.service.js';
import { tpl } from './templates.js';

/** Tells the shop about customer activity by email and Telegram. Call without awaiting: it never blocks the request. */
@Injectable()
export class StaffNotifier {
  constructor(
    private readonly settings: SettingsService,
    private readonly mail: MailService,
    private readonly telegram: TelegramService,
  ) {}

  private readonly orderUrl = (o: { id: string }) => `${env().ADMIN_URL}/don-hang/${o.id}`;

  async orderPlaced(o: NotifiedOrder) {
    const bank = await this.settings.bankAccount();
    await Promise.all([this.email('đơn hàng', o, this.orderUrl(o)), this.telegram.notify(telegramMessages.orderPlaced(o, bank, this.orderUrl(o)))]);
  }

  async rfqSubmitted(r: NotifiedRfq) {
    const url = `${env().ADMIN_URL}/bao-gia/${r.id}`;
    await Promise.all([this.email('yêu cầu báo giá', r, url), this.telegram.notify(telegramMessages.rfqSubmitted(r, url))]);
  }

  transferReported(o: NotifiedOrder, reportedAt: Date) {
    return this.telegram.notify(telegramMessages.transferReported(o, reportedAt, this.orderUrl(o)));
  }

  paymentRecorded(o: NotifiedOrder, p: NotifiedPayment) {
    return this.telegram.notify(telegramMessages.paymentRecorded(o, p, this.orderUrl(o)));
  }

  private async email(kind: 'đơn hàng' | 'yêu cầu báo giá', doc: { code: string; fullName: string; phone: string }, url: string) {
    const emails = (await this.settings.get('orderNotifyEmails')) ?? [];
    for (const to of emails) this.mail.send({ to, ...tpl.staffNewOrder(kind, doc.code, doc.fullName, doc.phone, url) });
  }
}
