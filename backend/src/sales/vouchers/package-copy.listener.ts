import { Injectable, OnModuleInit } from '@nestjs/common';
import { ActivityService } from '../../platform/activity/activity.service';
import { ClockService } from '../../platform/clock/clock.service';
import type { RequestContext } from '../../platform/context/request-context';
import { OutboxConsumers } from '../../platform/outbox/outbox.consumers';
import type { OutboxEnvelope } from '../../platform/outbox/outbox.types';
import type { Tx } from '../../platform/prisma/prisma.service';
import { SAL_ENTITY } from '../shared/sales.constants';
import { addCopiedPackage, cleanVoucherNo } from './vouchers.rules';

/** The Core event Sales listens to (EVENTS.md). The name is Core's; Sales never imports Core code. */
export const PACKAGE_DUPLICATED_EVENT = 'mdm.package.duplicated';
/** Listener name, stored in sys_event_handled. */
export const PACKAGE_COPY_LISTENER = 'sales.package-copy';

const SYSTEM = { code: 'SYSTEM', name: 'System' } as const;
const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

/** What the event carries: the copy's code, the package it was copied from, the vouchers picked and who picked them. */
export function readPackageDuplicated(payload: unknown): { code: string; from: string; vouchers: string[]; byName: string } | null {
  const p = payload as Record<string, unknown> | null;
  if (!p || typeof p.code !== 'string' || typeof p.from !== 'string' || !Array.isArray(p.vouchers)) return null;
  const vouchers = p.vouchers.filter((v): v is string => typeof v === 'string' && !!v.trim()).map(cleanVoucherNo);
  return { code: p.code, from: p.from, vouchers: [...new Set(vouchers)], byName: typeof p.byName === 'string' && p.byName ? p.byName : 'Core' };
}

/**
 * A package duplicated in Core (28 Dec 2026): the vouchers and cash rebates the person picked there get the copy's
 * code next to the old one, so the new package can take them too. Sales changes its own vouchers; Core only asks.
 * The old code stays, so orders already made are unchanged.
 */
@Injectable()
export class SalesPackageCopyListener implements OnModuleInit {
  constructor(
    private readonly consumers: OutboxConsumers,
    private readonly activity: ActivityService,
    private readonly clock: ClockService,
  ) {}

  onModuleInit(): void {
    this.consumers.listen(PACKAGE_DUPLICATED_EVENT, PACKAGE_COPY_LISTENER, (e, tx) => this.onDuplicated(e, tx));
  }

  async onDuplicated(event: OutboxEnvelope, tx: Tx): Promise<void> {
    const copy = readPackageDuplicated(event.payload);
    if (!copy || !copy.vouchers.length) return;
    const today = this.clock.today();
    const rows = await tx.salVoucher.findMany({ where: { tenantId: event.tenantId, voucherNo: { in: copy.vouchers } } });
    for (const v of rows) {
      const word = v.kind === 'REBATE' ? 'Cash rebate' : 'Voucher';
      const next = addCopiedPackage({ packageCodes: v.packageCodes, validUntil: iso(v.validUntil) }, copy.from, copy.code, today);
      if (next.packageCodes) {
        await tx.salVoucher.update({ where: { id: v.id }, data: { packageCodes: next.packageCodes, version: { increment: 1 }, updatedBy: SYSTEM.code } });
      }
      await this.activity.log(tx, this.ctx(event), {
        entityType: SAL_ENTITY.VOUCHER, entityId: v.id, docNo: v.voucherNo,
        action: next.packageCodes ? 'package_added' : 'package_not_added',
        message: next.packageCodes
          ? `Package ${copy.code} added, a copy of ${copy.from} (asked by ${copy.byName} in Core).`
          : `${word} ${v.voucherNo}: package ${copy.code} (a copy of ${copy.from}) was not added: ${next.note}.`,
        comment: null,
      });
    }
  }

  private ctx(event: OutboxEnvelope): RequestContext {
    return {
      tenantId: event.tenantId,
      branchCode: '',
      correlationId: event.correlationId,
      user: { id: SYSTEM.code, tenantId: event.tenantId, code: SYSTEM.code, name: SYSTEM.name, email: '', roles: [], branchCodes: [], department: null, jobTitle: null },
    };
  }
}
