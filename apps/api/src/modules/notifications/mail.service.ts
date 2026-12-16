import { Injectable, Logger } from '@nestjs/common';
import nodemailer, { Transporter } from 'nodemailer';
import { env } from '../../config/env.js';

export interface MailMessage {
  to: string;
  subject: string;
  html: string;
}

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transporter: Transporter;

  constructor() {
    const e = env();
    this.transporter = nodemailer.createTransport({
      host: e.SMTP_HOST,
      port: e.SMTP_PORT,
      secure: e.SMTP_PORT === 465,
      auth: e.SMTP_USER ? { user: e.SMTP_USER, pass: e.SMTP_PASS } : undefined,
    });
  }

  /** Fire-and-forget: mail failures must never break the business flow. */
  send(msg: MailMessage): void {
    if (env().NODE_ENV === 'test') return;
    this.transporter
      .sendMail({ from: env().SMTP_FROM, ...msg })
      .catch((err) => this.logger.warn({ err: String(err), to: msg.to, subject: msg.subject }, 'Mail send failed'));
  }
}

export function layout(title: string, body: string): string {
  return `<!doctype html><html><body style="font-family:Arial,sans-serif;background:#fdf2f8;padding:24px">
<div style="max-width:600px;margin:auto;background:#fff;border-radius:12px;padding:24px">
<h2 style="color:#db2777;margin-top:0">${title}</h2>${body}
<p style="color:#888;font-size:12px;margin-top:32px">Email tự động, vui lòng không trả lời.</p></div></body></html>`;
}

export const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
