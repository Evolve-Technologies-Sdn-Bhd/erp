import { Injectable } from '@nestjs/common';
import type { PrismaService, Tx } from '../prisma/prisma.service';
import { EMAIL_SENDERS_KEY, readSenders, resolveSender, type SenderPair } from './mail-sender.rules';

/**
 * The From and Reply-To an email is logged with (3 Dec 2026). Real sending comes later (CLAUDE.md: not built yet); the
 * email log keeps who it would come from, so the screens can say it.
 */
@Injectable()
export class MailSenderService {
  async resolve(db: Pick<PrismaService | Tx, 'sysSetting'>, tenantId: string, kind: string, branchCode: string | null | undefined): Promise<SenderPair> {
    const row = await db.sysSetting.findUnique({ where: { tenantId_key: { tenantId, key: EMAIL_SENDERS_KEY } } });
    return resolveSender(readSenders(row?.value), kind, branchCode);
  }
}
