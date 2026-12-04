import { Injectable, OnModuleInit } from '@nestjs/common';
import { MailKindsRegistry, type MailKindsProvider } from '../../platform/mail/mail-kinds.registry';
import { PrismaService } from '../../platform/prisma/prisma.service';

/** Tells Configuration which kinds of email Purchase sends (3 Dec 2026): one per email template, PURCHASE_<key>. */
@Injectable()
export class PurchaseMailKindsProvider implements MailKindsProvider, OnModuleInit {
  readonly module = 'purchase';

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: MailKindsRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async kinds(tenantId: string) {
    const rows = await this.prisma.purEmailTemplate.findMany({ where: { tenantId }, orderBy: { name: 'asc' }, select: { key: true, name: true } });
    return rows.map((r) => ({ key: `PURCHASE_${r.key}`, label: `Purchase · ${r.name}` }));
  }
}
