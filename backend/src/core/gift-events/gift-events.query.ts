import { Injectable } from '@nestjs/common';
import type { MdmGiftEvent, MdmGiftEventItem, MdmGiftEventPackage, Prisma } from '@prisma/client';
import { ActivityService } from '../../platform/activity/activity.service';
import { ClockService } from '../../platform/clock/clock.service';
import { PermissionRegistry } from '../../platform/context/permission.registry';
import type { RequestContext } from '../../platform/context/request-context';
import { NotFoundError } from '../../platform/http/errors';
import { ListQueryDto } from '../../platform/http/list-query.dto';
import { pageArgs, statusFromKey, statusKey, toListResponse, type StatusCounts } from '../../platform/http/list';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { CORE_PERMISSIONS as P } from '../core.permissions';
import { CORE_ENTITY } from '../core.constants';
import { linesText, PACKAGE_STATUSES, STATUS_LABEL } from '../packages/packages.rules';
import { actionRefusal, amountText, APPLIES_TO_LABEL, GIFT_BY_LABEL, giftEventStatus, packagesText, type AppliesTo, type GiftBy, type GiftEventAction, type GiftEventStatus } from './gift-events.rules';

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

/** Gift events list and record (Core › Packages › Gift Events). Reads mdm_ tables only. */
@Injectable()
export class GiftEventsQuery {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
    private readonly permissions: PermissionRegistry,
    private readonly clock: ClockService,
  ) {}

  private statusWhere(status: GiftEventStatus, today: string): Prisma.MdmGiftEventWhereInput {
    const t = day(today);
    if (status === 'SCHEDULED') return { runsFrom: { gt: t } };
    if (status === 'ENDED') return { runsUntil: { lt: t } };
    return { runsFrom: { lte: t }, OR: [{ runsUntil: null }, { runsUntil: { gte: t } }] };
  }

  async list(ctx: RequestContext, query: ListQueryDto) {
    const tenantId = ctx.tenantId;
    const today = this.clock.today();
    const q = query.q?.trim();
    const base: Prisma.MdmGiftEventWhereInput = { tenantId, ...(q && { OR: [{ code: { contains: q } }, { name: { contains: q } }] }) };
    const status = statusFromKey(query.status, PACKAGE_STATUSES);
    const where = status ? { AND: [base, this.statusWhere(status, today)] } : base;
    const [rows, total, ...perStatus] = await Promise.all([
      this.prisma.mdmGiftEvent.findMany({ where, orderBy: [{ runsFrom: 'desc' }, { code: 'asc' }], ...pageArgs(query) }),
      this.prisma.mdmGiftEvent.count({ where }),
      ...PACKAGE_STATUSES.map((s) => this.prisma.mdmGiftEvent.count({ where: { AND: [base, this.statusWhere(s, today)] } })),
    ]);
    const lines = await this.lines(tenantId, rows.map((r) => r.code));
    const items = rows.map((e) => {
      const own = this.own(lines, e.code);
      return { ...this.fields(e, today), giftsText: linesText(own.gifts), packagesText: packagesText(e.allPackages, own.packageCodes) };
    });
    const statusCounts: StatusCounts = { all: perStatus.reduce((a, n) => a + n, 0) };
    PACKAGE_STATUSES.forEach((s, i) => (statusCounts[statusKey(s)] = perStatus[i]!));
    return toListResponse(items, total, query, statusCounts);
  }

  async detail(ctx: RequestContext, id: string) {
    const tenantId = ctx.tenantId;
    const today = this.clock.today();
    const e = await this.load(ctx, id);
    const [lines, activity] = await Promise.all([this.lines(tenantId, [e.code]), this.activity.listFor(tenantId, CORE_ENTITY.GIFT_EVENT, e.id)]);
    const own = this.own(lines, e.code);
    const [items, packages] = await Promise.all([
      this.prisma.mdmItem.findMany({ where: { tenantId, code: { in: own.gifts.map((g) => g.itemCode) } }, select: { id: true, code: true, name: true } }),
      this.prisma.mdmPackage.findMany({ where: { tenantId, code: { in: own.packageCodes } }, select: { id: true, code: true, name: true } }),
    ]);
    const status = giftEventStatus(this.dates(e), today);
    const allowedActions: GiftEventAction[] = [];
    const refusals: Partial<Record<GiftEventAction, string>> = {};
    if (this.permissions.has(ctx.user.roles, P.PRICE_LIST_EDIT)) {
      for (const a of ['edit', 'end', 'delete'] as const) {
        const why = actionRefusal(e.code, status, a);
        if (why) refusals[a] = why;
        else allowedActions.push(a);
      }
    }
    return {
      ...this.fields(e, today),
      gifts: own.gifts.map((g) => {
        const item = items.find((i) => i.code === g.itemCode);
        return { itemId: item?.id ?? null, itemCode: g.itemCode, itemName: item?.name ?? g.itemCode, qty: g.qty.toFixed(4), uomCode: g.uomCode };
      }),
      packages: own.packageCodes.map((c) => {
        const p = packages.find((x) => x.code === c);
        return { id: p?.id ?? null, code: c, name: p?.name ?? c };
      }),
      activity,
      allowedActions,
      refusals,
    };
  }

  async load(ctx: RequestContext, id: string): Promise<MdmGiftEvent> {
    const e = await this.prisma.mdmGiftEvent.findFirst({ where: { id, tenantId: ctx.tenantId } });
    if (!e) throw new NotFoundError('Gift event');
    return e;
  }

  async lines(tenantId: string, codes: string[]): Promise<{ gifts: MdmGiftEventItem[]; packages: MdmGiftEventPackage[] }> {
    const where = { tenantId, eventCode: { in: codes } };
    const [gifts, packages] = await Promise.all([
      this.prisma.mdmGiftEventItem.findMany({ where, orderBy: { sortOrder: 'asc' } }),
      this.prisma.mdmGiftEventPackage.findMany({ where, orderBy: { packageCode: 'asc' } }),
    ]);
    return { gifts, packages };
  }

  own(lines: { gifts: MdmGiftEventItem[]; packages: MdmGiftEventPackage[] }, code: string) {
    return { gifts: lines.gifts.filter((g) => g.eventCode === code), packageCodes: lines.packages.filter((p) => p.eventCode === code).map((p) => p.packageCode) };
  }

  dates(e: MdmGiftEvent) {
    return { runsFrom: isoDay(e.runsFrom), runsUntil: e.runsUntil ? isoDay(e.runsUntil) : null, validUntil: e.validUntil ? isoDay(e.validUntil) : null };
  }

  private fields(e: MdmGiftEvent, today: string) {
    const status = giftEventStatus(this.dates(e), today);
    const minAmount = e.minAmount?.toFixed(2) ?? null;
    return {
      id: e.id, code: e.code, name: e.name, allPackages: e.allPackages, ...this.dates(e), status, statusLabel: STATUS_LABEL[status], version: e.version,
      // How it gives and for which orders (8 Dec 2026).
      giftBy: e.giftBy, giftByLabel: GIFT_BY_LABEL[e.giftBy as GiftBy] ?? e.giftBy, minAmount, amountBasis: e.amountBasis,
      amountText: amountText({ giftBy: e.giftBy, minAmount, amountBasis: e.amountBasis }),
      appliesTo: e.appliesTo, appliesToLabel: APPLIES_TO_LABEL[e.appliesTo as AppliesTo] ?? e.appliesTo,
    };
  }
}
