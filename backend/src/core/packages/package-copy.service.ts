import { Injectable } from '@nestjs/common';
import { ClockService } from '../../platform/clock/clock.service';
import type { RequestContext } from '../../platform/context/request-context';
import { BusinessRuleError, NotFoundError, ValidationFailedError } from '../../platform/http/errors';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { RecordUsageRegistry } from '../../platform/usage/record-usage.registry';
import { CORE_ENTITY, CORE_EVENT } from '../core.constants';
import { CoreRecordsService } from '../shared/core-records.service';
import { giftEventStatus } from '../gift-events/gift-events.rules';
import type { CarryOverDto } from './dto/package.dto';
import { copyCode, endRefusal, offersCopy, packageStatus, STATUS_LABEL } from './packages.rules';

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const listText = (codes: string[]) => codes.join(', ') || '—';

/**
 * Duplicate a package (28 Dec 2026, a client): an ended package is kept as it was, so a new version is a new package
 * made from a copy of it. The form is filled from the old one and saved as usual; then the gift events that list the
 * old package take the copy too, and Sales is asked to add it to the vouchers and cash rebates picked (Core never
 * writes sal_ tables). The old package and every order stay as they were.
 */
@Injectable()
export class PackageCopyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly records: CoreRecordsService,
    private readonly clock: ClockService,
    private readonly usage: RecordUsageRegistry,
  ) {}

  /** What the new form starts with: a free code. The picture is copied only when the copy is saved (PackagesService.create). */
  async start(ctx: RequestContext, id: string) {
    const p = await this.load(ctx.tenantId, id);
    const [codes, deleted] = await Promise.all([
      this.prisma.mdmPackage.findMany({ where: { tenantId: ctx.tenantId, code: { startsWith: `${p.code}-` } }, select: { code: true } }),
      this.prisma.sysActivity.findMany({ where: { tenantId: ctx.tenantId, entityType: CORE_ENTITY.PACKAGE, docNo: { startsWith: `${p.code}-` }, action: 'deleted' }, select: { docNo: true } }),
    ]);
    const taken = new Set([...codes.map((c) => c.code), ...deleted.map((d) => d.docNo ?? '')]);
    return { code: copyCode(p.code, (c) => taken.has(c)) };
  }

  /** After saving the copy: the gift events, vouchers and cash rebates that list the old package, and whether it can end now. */
  async choices(ctx: RequestContext, id: string, from: string) {
    const tenantId = ctx.tenantId;
    const today = this.clock.today();
    const copy = await this.load(tenantId, id);
    const old = await this.prisma.mdmPackage.findUnique({ where: { tenantId_code: { tenantId, code: from } } });
    if (!old) throw ValidationFailedError.field('from', `${from} is not a package.`);
    const oldDates = { runsFrom: isoDay(old.runsFrom), runsUntil: old.runsUntil ? isoDay(old.runsUntil) : null, endedOn: old.endedOn ? isoDay(old.endedOn) : null };
    const oldStatus = packageStatus(oldDates, today);
    const [events, usage] = await Promise.all([
      this.listedEvents(tenantId, from),
      this.usage.check({ tenantId, kind: 'PACKAGE', code: from }),
    ]);
    return {
      copy: { id: copy.id, code: copy.code },
      from: { id: old.id, code: old.code, name: old.name, version: old.version, status: oldStatus, statusLabel: STATUS_LABEL[oldStatus], canEnd: !endRefusal(old.code, oldStatus, oldDates.endedOn) },
      giftEvents: events
        .map((e) => ({ ...e, status: giftEventStatus({ runsFrom: e.runsFrom, runsUntil: e.runsUntil }, today) }))
        .filter((e) => offersCopy(e, from, copy.code))
        .map((e) => ({ code: e.code, name: e.name, statusLabel: STATUS_LABEL[e.status] })),
      vouchers: (usage.related ?? []).filter((r) => r.type === 'VOUCHER' || r.type === 'REBATE').map((r) => ({ code: r.code, name: r.name, typeLabel: r.typeLabel, statusLabel: r.statusLabel })),
    };
  }

  /** Adds the copy to the gift events picked, and asks Sales to add it to the vouchers picked. One transaction. */
  async carryOver(ctx: RequestContext, id: string, dto: CarryOverDto) {
    const tenantId = ctx.tenantId;
    const today = this.clock.today();
    const copy = await this.load(tenantId, id);
    if (dto.from === copy.code) throw ValidationFailedError.field('from', 'Pick the package it was copied from.');
    const wanted = new Set(dto.giftEvents.map((c) => c.trim().toUpperCase()));
    const events = (await this.listedEvents(tenantId, dto.from)).filter(
      (e) => wanted.has(e.code) && offersCopy({ ...e, status: giftEventStatus({ runsFrom: e.runsFrom, runsUntil: e.runsUntil }, today) }, dto.from, copy.code),
    );
    const vouchers = [...new Set(dto.vouchers.map((v) => v.trim().toUpperCase()).filter(Boolean))];
    if (!events.length && !vouchers.length) throw new BusinessRuleError('NOTHING_PICKED', 'Pick a gift event, voucher or cash rebate to add the copy to.');
    await this.prisma.$transaction(async (tx) => {
      for (const e of events) {
        const after = [...e.packageCodes, copy.code];
        await tx.mdmGiftEventPackage.create({ data: { tenantId, eventCode: e.code, packageCode: copy.code } });
        await tx.mdmGiftEvent.update({ where: { id: e.id }, data: { version: { increment: 1 }, updatedBy: ctx.user.code } });
        await this.records.record(tx, ctx, {
          entityType: CORE_ENTITY.GIFT_EVENT,
          entityId: e.id,
          code: e.code,
          action: 'updated',
          message: `Package ${copy.code} added, a copy of ${dto.from}`,
          changes: [{ field: 'packages', label: 'Packages', from: listText(e.packageCodes), to: listText(after) }],
          event: CORE_EVENT.GIFT_EVENT_UPDATED,
          snapshot: { code: e.code, packages: after },
        });
      }
      const said = [
        events.length ? `gift event${events.length === 1 ? '' : 's'} ${events.map((e) => e.code).join(', ')}` : null,
        vouchers.length ? `${vouchers.length === 1 ? 'voucher or cash rebate' : 'vouchers and cash rebates'} ${vouchers.join(', ')} (Sales adds it)` : null,
      ].filter(Boolean);
      await this.records.record(tx, ctx, {
        entityType: CORE_ENTITY.PACKAGE,
        entityId: copy.id,
        code: copy.code,
        action: 'duplicated',
        message: `Added to ${said.join(' and ')}, as ${dto.from} has`,
        event: CORE_EVENT.PACKAGE_DUPLICATED,
        snapshot: { code: copy.code, from: dto.from },
        extra: { from: dto.from, giftEvents: events.map((e) => e.code), vouchers, byName: ctx.user.name },
      });
    });
    return { giftEvents: events.map((e) => e.code), vouchers };
  }

  /** Gift events for listed packages that name the package. */
  private async listedEvents(tenantId: string, code: string) {
    const named = await this.prisma.mdmGiftEventPackage.findMany({ where: { tenantId, packageCode: code }, select: { eventCode: true } });
    const rows = await this.prisma.mdmGiftEvent.findMany({ where: { tenantId, allPackages: false, code: { in: named.map((n) => n.eventCode) } }, orderBy: { code: 'asc' } });
    const links = await this.prisma.mdmGiftEventPackage.findMany({ where: { tenantId, eventCode: { in: rows.map((r) => r.code) } }, orderBy: { packageCode: 'asc' } });
    return rows.map((e) => ({
      id: e.id, code: e.code, name: e.name, allPackages: e.allPackages,
      runsFrom: isoDay(e.runsFrom), runsUntil: e.runsUntil ? isoDay(e.runsUntil) : null,
      packageCodes: links.filter((l) => l.eventCode === e.code).map((l) => l.packageCode),
    }));
  }

  private async load(tenantId: string, id: string) {
    const p = await this.prisma.mdmPackage.findFirst({ where: { id, tenantId } });
    if (!p) throw new NotFoundError('Package');
    return p;
  }
}
