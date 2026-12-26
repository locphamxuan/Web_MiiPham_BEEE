import { Injectable } from '@nestjs/common';
import { Tx } from '../../prisma/prisma.service.js';

/** Generates human readable codes like ORD-261209-0001 (Vietnam date). */
@Injectable()
export class CodeService {
  async next(tx: Tx, prefix: 'ORD' | 'RFQ' | 'QUO' | 'IMP'): Promise<string> {
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: '2-digit', month: '2-digit', day: '2-digit' })
      .format(new Date())
      .replaceAll('-', '');
    const seq = await tx.codeSequence.upsert({
      where: { prefix_day: { prefix, day } },
      create: { prefix, day, value: 1 },
      update: { value: { increment: 1 } },
    });
    return `${prefix}-${day}-${String(seq.value).padStart(4, '0')}`;
  }
}
