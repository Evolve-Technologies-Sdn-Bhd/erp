import { Injectable, OnModuleInit } from '@nestjs/common';
import { MailKindsRegistry, type MailKindsProvider } from '../../platform/mail/mail-kinds.registry';
import { PrismaService } from '../../platform/prisma/prisma.service';

/** Tells Configuration which kinds of email Sales sends (3 Dec 2026): one per email template, SALES_<key>. */
@Injectable()
export class SalesMailKindsProvider implements MailKindsProvider, OnModuleInit {
  readonly module = 'sales';

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: MailKindsRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async kinds(tenantId: string) {
    const rows = await this.prisma.salEmailTemplate.findMany({ where: { tenantId }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: { key: true, name: true } });
    return rows.map((r) => ({ key: `SALES_${r.key}`, label: `Sales · ${r.name}` }));
  }
}
