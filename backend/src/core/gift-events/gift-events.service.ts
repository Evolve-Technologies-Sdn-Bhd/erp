import { Injectable } from '@nestjs/common';
import type { MdmGiftEvent } from '@prisma/client';
import { ClockService } from '../../platform/clock/clock.service';
import type { RequestContext } from '../../platform/context/request-context';
import { dec } from '../../platform/http/decimal';
import { BusinessRuleError, StaleVersionError, ValidationFailedError, type FieldError } from '../../platform/http/errors';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { CORE_ENTITY, CORE_EVENT } from '../core.constants';
import { type FieldChange, diffRecord } from '../shared/audit.rules';
import { CoreRecordsService } from '../shared/core-records.service';
import { itemUnits } from '../price-lists/price-lists.rules';
import { lineErrors, linesText, type LineItem, type PackageLine } from '../packages/packages.rules';
import type { CreateGiftEventDto, UpdateGiftEventDto } from './dto/gift-event.dto';
import { actionRefusal, amountText, APPLIES_TO_LABEL, eventErrors, GIFT_BY_LABEL, giftEventStatus, packagesText, type AppliesTo, type GiftBy } from './gift-events.rules';
import { GiftEventsQuery } from './gift-events.query';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const LABELS: Record<string, string> = { name: 'Name', runsFrom: 'Runs from', runsUntil: 'Runs until', validUntil: 'Valid until', giftBy: 'Gives the gift', amount: 'Order amount', appliesTo: 'For', packages: 'Packages', gifts: 'Gifts' };

/**
 * Gift event commands: create, update, end now and delete (7 Dec 2026). One transaction each, with the activity line
 * (before and after values) and an mdm.gift_event.* event, like every Core record. Changed with core.price_list.edit,
 * as packages are.
 */
@Injectable()
export class GiftEventsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly records: CoreRecordsService,
    private readonly clock: ClockService,
    private readonly query: GiftEventsQuery,
  ) {}

  async create(ctx: RequestContext, dto: CreateGiftEventDto) {
    const tenantId = ctx.tenantId;
    const errors = [...(await this.codeErrors(tenantId, dto.code)), ...(await this.check(tenantId, dto))];
    if (errors.length) throw new ValidationFailedError(errors);
    const gifts = this.lines(dto);
    const codes = this.packageCodes(dto);
    const id = await this.prisma.$transaction(async (tx) => {
      const row = await tx.mdmGiftEvent.create({ data: { tenantId, code: dto.code, ...this.data(dto), createdBy: ctx.user.code, updatedBy: ctx.user.code } });
      await this.writeLines(tx, tenantId, row.code, gifts, codes);
      const after = this.audit(dto, gifts, codes);
      await this.records.record(tx, ctx, {
        entityType: CORE_ENTITY.GIFT_EVENT,
        entityId: row.id,
        code: row.code,
        action: 'created',
        message: `Gift event ${row.code} created`,
        changes: diffRecord(null, after, LABELS),
        event: CORE_EVENT.GIFT_EVENT_UPDATED,
        snapshot: { ...after, code: row.code },
        extra: { created: true },
      });
      return row.id;
    });
    return this.query.detail(ctx, id);
  }

  async update(ctx: RequestContext, id: string, dto: UpdateGiftEventDto) {
    const tenantId = ctx.tenantId;
    const before = await this.query.load(ctx, id);
    if (before.version !== dto.version) throw new StaleVersionError();
    const refusal = actionRefusal(before.code, giftEventStatus(this.query.dates(before), this.clock.today()), 'edit');
    if (refusal) throw new BusinessRuleError('GIFT_EVENT_ENDED', refusal);
    const gifts = this.lines(dto);
    const codes = this.packageCodes(dto);
    const changes = diffRecord(await this.auditOf(before), this.audit(dto, gifts, codes), LABELS);
    if (!changes.length) return this.query.detail(ctx, id);
    const errors = await this.check(tenantId, dto);
    if (errors.length) throw new ValidationFailedError(errors);
    await this.prisma.$transaction(async (tx) => {
      const saved = await tx.mdmGiftEvent.updateMany({ where: { id, tenantId, version: dto.version }, data: { ...this.data(dto), version: { increment: 1 }, updatedBy: ctx.user.code } });
      if (saved.count === 0) throw new StaleVersionError();
      await tx.mdmGiftEventItem.deleteMany({ where: { tenantId, eventCode: before.code } });
      await tx.mdmGiftEventPackage.deleteMany({ where: { tenantId, eventCode: before.code } });
      await this.writeLines(tx, tenantId, before.code, gifts, codes);
      await this.records.record(tx, ctx, {
        entityType: CORE_ENTITY.GIFT_EVENT,
        entityId: id,
        code: before.code,
        action: 'updated',
        message: changes.length === 1 ? `${changes[0]!.label}: ${changes[0]!.from ?? '—'} → ${changes[0]!.to ?? '—'}` : `Gift event ${before.code} changed (${changes.map((c) => c.label.toLowerCase()).join(', ')})`,
        changes,
        event: CORE_EVENT.GIFT_EVENT_UPDATED,
        snapshot: { ...this.audit(dto, gifts, codes), code: before.code },
      });
    });
    return this.query.detail(ctx, id);
  }

  /** End now: today is its last day; orders dated from tomorrow get no event gift. */
  async end(ctx: RequestContext, id: string, version: number) {
    const tenantId = ctx.tenantId;
    const today = this.clock.today();
    const e = await this.query.load(ctx, id);
    if (e.version !== version) throw new StaleVersionError();
    const refusal = actionRefusal(e.code, giftEventStatus(this.query.dates(e), today), 'end');
    if (refusal) throw new BusinessRuleError('GIFT_EVENT_STATUS', refusal);
    const was = this.query.dates(e).runsUntil;
    await this.prisma.$transaction(async (tx) => {
      // Ended for fair orders too (7 Dec 2026): a later valid date comes back to today.
      const validLater = e.validUntil !== null && e.validUntil > day(today);
      const saved = await tx.mdmGiftEvent.updateMany({ where: { id, tenantId, version }, data: { runsUntil: day(today), ...(validLater && { validUntil: day(today) }), version: { increment: 1 }, updatedBy: ctx.user.code } });
      if (saved.count === 0) throw new StaleVersionError();
      await this.records.record(tx, ctx, {
        entityType: CORE_ENTITY.GIFT_EVENT,
        entityId: id,
        code: e.code,
        action: 'ended',
        message: `Gift event ${e.code} ended. Today is its last day.`,
        changes: [{ field: 'runsUntil', label: 'Runs until', from: was, to: today }],
        event: CORE_EVENT.GIFT_EVENT_UPDATED,
        snapshot: { code: e.code, runsUntil: today },
      });
    });
    return this.query.detail(ctx, id);
  }

  /** Delete, only before it starts. The code is never used again. */
  async remove(ctx: RequestContext, id: string, version: number) {
    const tenantId = ctx.tenantId;
    const e = await this.query.load(ctx, id);
    if (e.version !== version) throw new StaleVersionError();
    const refusal = actionRefusal(e.code, giftEventStatus(this.query.dates(e), this.clock.today()), 'delete');
    if (refusal) throw new BusinessRuleError('GIFT_EVENT_STARTED', refusal);
    const snapshot = await this.auditOf(e);
    await this.prisma.$transaction(async (tx) => {
      await tx.mdmGiftEventItem.deleteMany({ where: { tenantId, eventCode: e.code } });
      await tx.mdmGiftEventPackage.deleteMany({ where: { tenantId, eventCode: e.code } });
      const gone = await tx.mdmGiftEvent.deleteMany({ where: { id, tenantId, version } });
      if (gone.count === 0) throw new StaleVersionError();
      await this.records.record(tx, ctx, {
        entityType: CORE_ENTITY.GIFT_EVENT,
        entityId: id,
        code: e.code,
        action: 'deleted',
        message: `Gift event ${e.code} deleted`,
        event: CORE_EVENT.GIFT_EVENT_DELETED,
        snapshot: { ...snapshot, code: e.code },
      });
    });
    return { deleted: true, code: e.code };
  }

  /** What saving would do, without saving (the import's Check): the form's own problems and the changed fields. */
  async preview(ctx: RequestContext, dto: CreateGiftEventDto | UpdateGiftEventDto, before: MdmGiftEvent | null): Promise<{ errors: FieldError[]; changes: FieldChange[] }> {
    const errors = [...(before ? [] : await this.codeErrors(ctx.tenantId, (dto as CreateGiftEventDto).code)), ...(await this.check(ctx.tenantId, dto))];
    if (before) {
      const refusal = actionRefusal(before.code, giftEventStatus(this.query.dates(before), this.clock.today()), 'edit');
      if (refusal) errors.unshift({ field: 'code', message: refusal });
    }
    const after = this.audit(dto, this.lines(dto), this.packageCodes(dto));
    return { errors, changes: diffRecord(before ? await this.auditOf(before) : null, after, LABELS) };
  }

  private async codeErrors(tenantId: string, code: string): Promise<FieldError[]> {
    const [taken, deleted] = await Promise.all([
      this.prisma.mdmGiftEvent.findUnique({ where: { tenantId_code: { tenantId, code } }, select: { name: true } }),
      this.prisma.sysActivity.findFirst({ where: { tenantId, entityType: CORE_ENTITY.GIFT_EVENT, docNo: code, action: 'deleted' }, select: { id: true } }),
    ]);
    if (taken) return [{ field: 'code', message: `${code} is already the code of ${taken.name}.` }];
    if (deleted) return [{ field: 'code', message: `${code} belonged to a gift event that was deleted. Codes are never used again.` }];
    return [];
  }

  private lines(dto: CreateGiftEventDto | UpdateGiftEventDto): PackageLine[] {
    return dto.gifts.map((g) => ({ itemCode: g.itemCode.trim().toUpperCase(), qty: dec(g.qty), uomCode: g.uomCode }));
  }

  private packageCodes(dto: CreateGiftEventDto | UpdateGiftEventDto): string[] {
    return dto.allPackages ? [] : [...new Set(dto.packageCodes.map((c) => c.trim().toUpperCase()).filter(Boolean))].sort();
  }

  /** How it gives and for which orders (8 Dec 2026): an amount and its basis only for an event given on the order amount. */
  private options(dto: CreateGiftEventDto | UpdateGiftEventDto) {
    const giftBy = (dto.giftBy ?? 'PACKAGE') as GiftBy;
    const byAmount = giftBy === 'ORDER_AMOUNT';
    return {
      giftBy, appliesTo: (dto.appliesTo ?? 'FAIR') as AppliesTo,
      minAmount: byAmount && dto.minAmount ? dec(dto.minAmount).toFixed(2) : null,
      amountBasis: byAmount ? (dto.amountBasis ?? null) : null,
    };
  }

  private data(dto: CreateGiftEventDto | UpdateGiftEventDto) {
    const o = this.options(dto);
    return {
      name: dto.name, runsFrom: day(dto.runsFrom), runsUntil: dto.runsUntil ? day(dto.runsUntil) : null, validUntil: dto.validUntil ? day(dto.validUntil) : null, allPackages: dto.allPackages,
      giftBy: o.giftBy, appliesTo: o.appliesTo, minAmount: o.minAmount, amountBasis: o.amountBasis,
    };
  }

  private async writeLines(tx: Tx, tenantId: string, eventCode: string, gifts: PackageLine[], packageCodes: string[]) {
    if (gifts.length) await tx.mdmGiftEventItem.createMany({ data: gifts.map((g, i) => ({ tenantId, eventCode, itemCode: g.itemCode, qty: g.qty, uomCode: g.uomCode, sortOrder: i + 1 })) });
    if (packageCodes.length) await tx.mdmGiftEventPackage.createMany({ data: packageCodes.map((packageCode) => ({ tenantId, eventCode, packageCode })) });
  }

  private audit(dto: CreateGiftEventDto | UpdateGiftEventDto, gifts: PackageLine[], codes: string[]): Record<string, string | null> {
    const o = this.options(dto);
    return {
      name: dto.name, runsFrom: dto.runsFrom, runsUntil: dto.runsUntil ?? null, validUntil: dto.validUntil ?? null,
      giftBy: GIFT_BY_LABEL[o.giftBy], amount: amountText(o), appliesTo: APPLIES_TO_LABEL[o.appliesTo],
      packages: packagesText(dto.allPackages, codes), gifts: linesText(gifts),
    };
  }

  private async auditOf(e: MdmGiftEvent): Promise<Record<string, string | null>> {
    const own = this.query.own(await this.query.lines(e.tenantId, [e.code]), e.code);
    const dates = this.query.dates(e);
    const o = { giftBy: e.giftBy, minAmount: e.minAmount?.toFixed(2) ?? null, amountBasis: e.amountBasis };
    return {
      name: e.name, runsFrom: dates.runsFrom, runsUntil: dates.runsUntil, validUntil: dates.validUntil,
      giftBy: GIFT_BY_LABEL[e.giftBy as GiftBy] ?? e.giftBy, amount: amountText(o), appliesTo: APPLIES_TO_LABEL[e.appliesTo as AppliesTo] ?? e.appliesTo,
      packages: packagesText(e.allPackages, own.packageCodes), gifts: linesText(own.gifts),
    };
  }

  /** The dates and lists fit; each gift is an active item in one of its units; each package exists. */
  private async check(tenantId: string, dto: CreateGiftEventDto | UpdateGiftEventDto): Promise<FieldError[]> {
    const gifts = this.lines(dto);
    const codes = this.packageCodes(dto);
    const o = this.options(dto);
    const errors = eventErrors({
      runsFrom: dto.runsFrom, runsUntil: dto.runsUntil ?? null, validUntil: dto.validUntil ?? null, allPackages: dto.allPackages, packageCount: codes.length, giftCount: gifts.length,
      giftBy: o.giftBy, appliesTo: o.appliesTo, minAmount: o.minAmount, amountBasis: o.amountBasis,
    });
    const itemCodes = [...new Set(gifts.map((g) => g.itemCode))];
    const [rows, conversions, packages] = await Promise.all([
      this.prisma.mdmItem.findMany({ where: { tenantId, code: { in: itemCodes } }, select: { code: true, name: true, status: true, isSellable: true, baseUom: true } }),
      this.prisma.mdmUomConversion.findMany({ where: { tenantId, itemCode: { in: itemCodes } }, select: { itemCode: true, fromUom: true, toUom: true } }),
      this.prisma.mdmPackage.findMany({ where: { tenantId, code: { in: codes } }, select: { code: true } }),
    ]);
    const known = new Map<string, LineItem>(rows.map((i) => [i.code, { name: i.name, status: i.status, isSellable: i.isSellable, units: itemUnits(i.baseUom, conversions.filter((c) => c.itemCode === i.code)) }]));
    errors.push(...lineErrors('gifts', gifts, known));
    const missing = codes.filter((c) => !packages.some((p) => p.code === c));
    if (missing.length) errors.push({ field: 'packageCodes', message: `${missing.join(', ')} ${missing.length === 1 ? 'is not a package' : 'are not packages'} in Core.` });
    return errors;
  }
}
