import { Injectable } from '@nestjs/common';
import { Tx } from '../../prisma/prisma.service.js';

@Injectable()
export class CustomersService {
  /**
   * Guest checkout / RFQ: reuse the lead with the same phone (or email) when it has no account,
   * otherwise create a new lead. Registered accounts are never modified by guest submissions.
   */
  async upsertLead(
    tx: Tx,
    c: { fullName: string; phone: string; email?: string | null; companyName?: string | null; taxCode?: string | null; source: string },
  ): Promise<string> {
    const email = c.email ? c.email.toLowerCase() : null;
    const existing = await tx.customer.findFirst({
      where: { deletedAt: null, OR: [{ phone: c.phone }, ...(email ? [{ email }] : [])] },
      orderBy: { createdAt: 'asc' },
    });
    if (existing) {
      if (!existing.passwordHash) {
        await tx.customer.update({
          where: { id: existing.id },
          data: {
            fullName: c.fullName,
            companyName: c.companyName || existing.companyName,
            taxCode: c.taxCode || existing.taxCode,
            email: existing.email ?? (email && !(await tx.customer.findUnique({ where: { email } })) ? email : existing.email),
          },
        });
      }
      return existing.id;
    }
    const emailFree = email ? !(await tx.customer.findUnique({ where: { email } })) : false;
    const created = await tx.customer.create({
      data: {
        fullName: c.fullName,
        phone: c.phone,
        email: emailFree ? email : null,
        companyName: c.companyName || null,
        taxCode: c.taxCode || null,
        source: c.source,
        type: 'LEAD',
      },
    });
    return created.id;
  }
}
