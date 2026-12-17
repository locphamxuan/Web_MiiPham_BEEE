import { Injectable, Logger } from '@nestjs/common';
import { PrismaService, Tx } from '../../prisma/prisma.service.js';
import { RequestContext } from '../../common/context/request-context.js';
import { Prisma } from '../../generated/prisma/client.js';
import { bigintReplacer } from '../../common/utils/bigint-json.js';

export interface AuditEntry {
  action: string;
  entityType: string;
  entityId?: string;
  before?: unknown;
  after?: unknown;
}

const toJson = (v: unknown) =>
  v === undefined ? undefined : (JSON.parse(JSON.stringify(v, bigintReplacer)) as Prisma.InputJsonValue);

const SENSITIVE = /password|token|secret/i;
function redact(v: unknown): unknown {
  if (!v || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(redact);
  return Object.fromEntries(Object.entries(v).map(([k, val]) => [k, SENSITIVE.test(k) ? '[REDACTED]' : redact(val)]));
}

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);
  constructor(private readonly prisma: PrismaService) {}

  async log(entry: AuditEntry, tx?: Tx) {
    const ctx = RequestContext.get();
    const db = tx ?? this.prisma;
    try {
      await db.auditLog.create({
        data: {
          actorType: ctx.actor?.type ?? 'SYSTEM',
          actorId: ctx.actor?.id,
          action: entry.action,
          entityType: entry.entityType,
          entityId: entry.entityId,
          before: toJson(redact(entry.before)),
          after: toJson(redact(entry.after)),
          ip: ctx.ip,
          userAgent: ctx.userAgent,
          correlationId: ctx.requestId,
        },
      });
    } catch (err) {
      if (tx) throw err;
      this.logger.error({ err }, 'Failed to write audit log');
    }
  }

  async statusChange(
    entityType: string,
    entityId: string,
    fromStatus: string | null,
    toStatus: string,
    note?: string,
    tx?: Tx,
  ) {
    const ctx = RequestContext.get();
    const db = tx ?? this.prisma;
    await db.statusHistory.create({
      data: { entityType, entityId, fromStatus, toStatus, note, actorType: ctx.actor?.type ?? 'SYSTEM', actorId: ctx.actor?.id },
    });
    await this.log({ action: 'status.change', entityType, entityId, before: { status: fromStatus }, after: { status: toStatus, note } }, tx);
  }
}
