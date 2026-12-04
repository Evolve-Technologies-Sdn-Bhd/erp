import { Inject, Injectable } from '@nestjs/common';
import { MASTER_DATA_PORT, type MasterDataPort } from '../../master-data/master-data.port';
import { SalesAreaService } from '../shared/sales-area.service';
import { Prisma, type SalVoucher } from '@prisma/client';
import { ActivityService } from '../../platform/activity/activity.service';
import { ClockService } from '../../platform/clock/clock.service';
import type { RequestContext } from '../../platform/context/request-context';
import { PermissionRegistry } from '../../platform/context/permission.registry';
import { dec, toMoney } from '../../platform/http/decimal';
import { BusinessRuleError, NotFoundError, StaleVersionError, ValidationFailedError } from '../../platform/http/errors';
import { toListResponse } from '../../platform/http/list';
import type { ListQueryDto } from '../../platform/http/list-query.dto';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { asSystem } from '../../platform/scope/data-scope';
import { SALES_PERMISSIONS as P } from '../sales.permissions';
import { SAL_ENTITY } from '../shared/sales.constants';
import type { VoucherInput } from '../shared/voucher.rules';
import type { SaveVoucherDto } from './vouchers.dto';
import { cleanVoucherNo, fromList, joinList, limitRefusal, listOf, usesText, VOUCHER_STATUS_LABEL, voucherErrors, voucherStatus, type ListedVoucher, type OrderFacts, type VoucherFields, type VoucherKind } from './vouchers.rules';

const iso = (d: Date) => d.toISOString().slice(0, 10);
const day = (v: string) => new Date(`${v}T00:00:00.000Z`);
const rm = (v: Parameters<typeof toMoney>[0]) => toMoney(v).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** S37 · Vouchers (phase 5): the list Sales Support keeps, and what an order may take from it. */
@Injectable()
export class VouchersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activity: ActivityService,
    private readonly clock: ClockService,
    private readonly permissions: PermissionRegistry,
    private readonly areas: SalesAreaService,
    @Inject(MASTER_DATA_PORT) private readonly masterData: MasterDataPort,
  ) {}

  async on(tenantId: string): Promise<boolean> {
    return Boolean((await this.prisma.salSetting.findUnique({ where: { tenantId }, select: { voucherControl: true } }))?.voucherControl);
  }

  /**
   * Orders using each voucher, whoever's they are (4 Dec 2026). An order gives its use back when it is cancelled, or when
   * a cancel order closed it with nothing delivered (that is how Sales cancels an order: DONE with the balance cancelled).
   * A draft that was never released does not use one up: it is checked again when it is released (`checkAtRelease`), so
   * a draft left lying about never holds a voucher. `drafts` counts them too, for deleting or changing a voucher.
   */
  private uses(tenantId: string, nos: string[], exceptOrderId?: string, opts: { drafts?: boolean } = {}, db: Pick<Tx, 'salOrderVoucher'> = this.prisma): Promise<Map<string, number>> {
    return asSystem(async () => {
      if (!nos.length) return new Map();
      const rows = await db.salOrderVoucher.groupBy({
        by: ['voucherNo'], _count: { _all: true },
        where: { tenantId, voucherNo: { in: nos }, salesOrder: usingOrder(opts.drafts === true), ...(exceptOrderId && { salesOrderId: { not: exceptOrderId } }) },
      });
      return new Map(rows.map((r) => [r.voucherNo, r._count._all]));
    });
  }

  /**
   * Release (4 Dec 2026): the order's vouchers from the list may still be used as many times as the list allows. The
   * vouchers' rows are locked, so two orders released at the same moment cannot both take the last use.
   */
  async checkAtRelease(tx: Tx, tenantId: string, orderId: string, vouchers: { voucherNo: string; kind?: string | null }[]): Promise<void> {
    if (!vouchers.length || !(await this.on(tenantId))) return;
    const nos = [...new Set(vouchers.map((v) => v.voucherNo))];
    const rows = await tx.$queryRaw<{ voucherNo: string; kind: string; maxUses: number | null }[]>`
      SELECT voucherNo, kind, maxUses FROM sal_voucher WHERE tenantId = ${tenantId} AND voucherNo IN (${Prisma.join(nos)}) FOR UPDATE`;
    const others = await this.uses(tenantId, nos, orderId, {}, tx);
    for (const no of nos) {
      const row = rows.find((r) => r.voucherNo === no);
      if (!row || row.maxUses === null) continue;
      const here = vouchers.filter((v) => v.voucherNo === no).length;
      const used = others.get(no) ?? 0;
      if (used + here > Number(row.maxUses)) {
        throw new BusinessRuleError('VOUCHER_USED_UP', `${no} is used up: ${used} of ${row.maxUses} orders already have it. Take it off the order, then release it.`);
      }
    }
  }

  private view(v: SalVoucher, uses: number, canManage: boolean) {
    const status = voucherStatus({ validFrom: iso(v.validFrom), validUntil: v.validUntil ? iso(v.validUntil) : null, maxUses: v.maxUses }, uses, this.clock.today());
    return {
      id: v.id, voucherNo: v.voucherNo, description: v.description, amount: toMoney(v.amount), validFrom: iso(v.validFrom), validUntil: v.validUntil ? iso(v.validUntil) : null,
      maxUses: v.maxUses, uses, usesText: usesText(uses, v.maxUses), status, statusLabel: VOUCHER_STATUS_LABEL[status], updatedBy: v.updatedBy, version: v.version,
      kind: v.kind as VoucherKind, areaCodes: listOf(v.areaCodes), branchCodes: listOf(v.branchCodes), packageCodes: listOf(v.packageCodes),
      allowedActions: canManage ? [status !== 'ENDED' && 'edit', (status === 'RUNNING' || status === 'USED_UP') && 'end', uses === 0 && 'delete'].filter(Boolean) : [],
    };
  }

  async list(ctx: RequestContext, query: ListQueryDto & { kind?: string }) {
    const q = query.q?.trim();
    const kind = query.kind === 'REBATE' ? 'REBATE' : 'VOUCHER';
    const [rows, on] = await Promise.all([
      this.prisma.salVoucher.findMany({ where: { tenantId: ctx.tenantId, kind, ...(q && { OR: [{ voucherNo: { contains: q } }, { description: { contains: q } }] }) }, orderBy: [{ validFrom: 'desc' }, { voucherNo: 'asc' }] }),
      this.on(ctx.tenantId),
    ]);
    const uses = await this.uses(ctx.tenantId, rows.map((r) => r.voucherNo));
    const canManage = this.permissions.has(ctx.user.roles, P.VOUCHER_MANAGE);
    const all = rows.map((r) => this.view(r, uses.get(r.voucherNo) ?? 0, canManage));
    const count = (...s: string[]) => all.filter((v) => s.includes(v.status)).length;
    const tab = query.status;
    const picked = tab === 'running' ? all.filter((v) => v.status === 'RUNNING') : tab === 'scheduled' ? all.filter((v) => v.status === 'SCHEDULED') : tab === 'ended' ? all.filter((v) => v.status === 'ENDED' || v.status === 'USED_UP') : all;
    return {
      ...toListResponse(picked.slice((query.page - 1) * query.pageSize, query.page * query.pageSize), picked.length, query, { all: all.length, running: count('RUNNING'), scheduled: count('SCHEDULED'), ended: count('ENDED', 'USED_UP') }),
      on, canManage,
    };
  }

  async get(ctx: RequestContext, id: string) {
    const v = await this.load(ctx, id);
    const uses = (await this.uses(ctx.tenantId, [v.voucherNo])).get(v.voucherNo) ?? 0;
    return { ...this.view(v, uses, this.permissions.has(ctx.user.roles, P.VOUCHER_MANAGE)), activity: await this.activity.listFor(ctx.tenantId, SAL_ENTITY.VOUCHER, v.id) };
  }

  async create(ctx: RequestContext, dto: SaveVoucherDto) {
    const f = this.fields(dto);
    const errors = [...voucherErrors(f), ...(await this.limitErrors(ctx.tenantId, f))];
    if (!errors.some((e) => e.field === 'voucherNo') && (await this.prisma.salVoucher.findFirst({ where: { tenantId: ctx.tenantId, voucherNo: f.voucherNo } }))) {
      errors.push({ field: 'voucherNo', message: `${f.voucherNo} is on the list already.` });
    }
    if (errors.length) throw new ValidationFailedError(errors);
    const id = await this.prisma.$transaction(async (tx) => {
      const v = await tx.salVoucher.create({ data: { tenantId: ctx.tenantId, ...this.data(f), createdBy: ctx.user.code, updatedBy: ctx.user.code } });
      await this.log(tx, ctx, v, 'created', `Added by ${ctx.user.name}: ${f.description}, RM ${rm(f.amount)} off, ${this.datesText(f)}${this.limitsText(f) ? `, ${this.limitsText(f)}` : ''}`);
      return v.id;
    });
    return this.get(ctx, id);
  }

  async update(ctx: RequestContext, id: string, dto: SaveVoucherDto) {
    const v = await this.load(ctx, id);
    const uses = (await this.uses(ctx.tenantId, [v.voucherNo], undefined, { drafts: true })).get(v.voucherNo) ?? 0;
    const f = { ...this.fields(dto), kind: v.kind as VoucherKind };
    const errors = [...voucherErrors(f, { uses, voucherNo: v.voucherNo, amount: v.amount }), ...(await this.limitErrors(ctx.tenantId, f))];
    if (f.voucherNo !== v.voucherNo && !errors.some((e) => e.field === 'voucherNo') && (await this.prisma.salVoucher.findFirst({ where: { tenantId: ctx.tenantId, voucherNo: f.voucherNo } }))) {
      errors.push({ field: 'voucherNo', message: `${f.voucherNo} is on the list already.` });
    }
    if (errors.length) throw new ValidationFailedError(errors);
    const was = {
      voucherNo: v.voucherNo, description: v.description, amount: toMoney(v.amount), validFrom: iso(v.validFrom), validUntil: v.validUntil ? iso(v.validUntil) : null, maxUses: v.maxUses,
      areaCodes: listOf(v.areaCodes), branchCodes: listOf(v.branchCodes), packageCodes: listOf(v.packageCodes),
    };
    const changes = [
      was.voucherNo !== f.voucherNo && `number ${was.voucherNo} → ${f.voucherNo}`,
      was.description !== f.description && `name “${was.description}” → “${f.description}”`,
      !dec(was.amount).eq(dec(f.amount)) && `amount ${rm(was.amount)} → ${rm(f.amount)}`,
      this.datesText(was) !== this.datesText(f) && `${this.datesText(was)} → ${this.datesText(f)}`,
      was.maxUses !== f.maxUses && `uses ${was.maxUses ?? 'no limit'} → ${f.maxUses ?? 'no limit'}`,
      this.limitsText(was) !== this.limitsText(f) && `limits ${this.limitsText(was) || 'none'} → ${this.limitsText(f) || 'none'}`,
    ].filter(Boolean);
    if (changes.length) {
      await this.prisma.$transaction(async (tx) => {
        await this.bump(tx, ctx, id, dto.version!, this.data(f));
        await this.log(tx, ctx, v, 'saved', `Changed by ${ctx.user.name}: ${changes.join('; ')}`);
      });
    }
    return this.get(ctx, id);
  }

  /** Today is its last day; orders that have it keep it. */
  async end(ctx: RequestContext, id: string, version: number) {
    const v = await this.load(ctx, id);
    const today = this.clock.today();
    const until = v.validUntil ? iso(v.validUntil) : null;
    if (iso(v.validFrom) > today) throw new BusinessRuleError('ACTION_NOT_ALLOWED', `${v.voucherNo} has not started yet. Change its dates or delete it instead.`);
    if (until && until <= today) throw new BusinessRuleError('ACTION_NOT_ALLOWED', until === today ? `Today is the last day of ${v.voucherNo} already.` : `${v.voucherNo} ended on ${until}.`);
    await this.prisma.$transaction(async (tx) => {
      await this.bump(tx, ctx, id, version, { validUntil: day(today) });
      await this.log(tx, ctx, v, 'ended', `Ended by ${ctx.user.name}: ${today} is its last day`);
    });
    return this.get(ctx, id);
  }

  async remove(ctx: RequestContext, id: string, version: number) {
    const v = await this.load(ctx, id);
    const uses = (await this.uses(ctx.tenantId, [v.voucherNo], undefined, { drafts: true })).get(v.voucherNo) ?? 0;
    if (uses) throw new BusinessRuleError('IN_USE', `${v.voucherNo} is on ${uses} ${uses === 1 ? 'order' : 'orders'}, so it cannot be deleted. End it instead.`);
    await this.prisma.$transaction(async (tx) => {
      const r = await tx.salVoucher.deleteMany({ where: { id, tenantId: ctx.tenantId, version } });
      if (r.count === 0) throw new StaleVersionError();
      await this.log(tx, ctx, v, 'deleted', `Deleted by ${ctx.user.name}: ${v.description}, RM ${rm(v.amount)} off`);
    });
    return { deleted: true, voucherNo: v.voucherNo };
  }

  /** The facts an order's vouchers are checked against (3 Dec 2026): its area, branch and packages. */
  async orderFacts(tenantId: string, o: { branchCode: string; customerCode: string | null; deliveryArea?: string | null; packageCodes: (string | null | undefined)[] }): Promise<OrderFacts> {
    return {
      areaCode: await this.areas.codeOf(tenantId, o.customerCode, o.deliveryArea),
      branchCode: o.branchCode,
      packageCodes: [...new Set(o.packageCodes.filter((p): p is string => Boolean(p)))],
    };
  }

  /**
   * What an order of a date may take, for the picker on the sales order: vouchers, or cash rebates. With the order's
   * facts, one it cannot take comes back greyed out with why (3 Dec 2026, the client's choice); a used-up one is left out.
   */
  async running(ctx: RequestContext, date: string, orderId?: string, kind: VoucherKind = 'VOUCHER', facts: OrderFacts | null = null) {
    if (!(await this.on(ctx.tenantId))) return { items: [] };
    const rows = await this.prisma.salVoucher.findMany({
      where: { tenantId: ctx.tenantId, kind, validFrom: { lte: day(date) }, OR: [{ validUntil: null }, { validUntil: { gte: day(date) } }] }, orderBy: [{ amount: 'asc' }, { voucherNo: 'asc' }],
    });
    const uses = await this.uses(ctx.tenantId, rows.map((r) => r.voucherNo), orderId);
    return {
      items: rows.filter((r) => r.maxUses === null || (uses.get(r.voucherNo) ?? 0) < r.maxUses).map((r) => {
        const limits = { areaCodes: listOf(r.areaCodes), branchCodes: listOf(r.branchCodes), packageCodes: listOf(r.packageCodes) };
        const why = facts ? limitRefusal(r.voucherNo, limits, facts) : null;
        return {
          voucherNo: r.voucherNo, description: r.description, amount: toMoney(r.amount), validUntil: r.validUntil ? iso(r.validUntil) : null,
          left: r.maxUses === null ? null : r.maxUses - (uses.get(r.voucherNo) ?? 0), kind: r.kind as VoucherKind, ...limits, usable: !why, why,
        };
      }),
    };
  }

  /**
   * The order's vouchers and cash rebates from the list, or the vouchers as typed while the company does not control
   * them (cash rebates only come from the list).
   */
  async forOrder(
    ctx: RequestContext, asked: VoucherInput[], orderDate: string,
    order: { id: string; vouchers: { voucherNo: string; amount: VoucherInput['amount']; description: string; kind?: string; packageCode?: string | null }[] } | null,
    facts: OrderFacts,
  ): Promise<VoucherInput[]> {
    if (!asked.length) return asked;
    if (!(await this.on(ctx.tenantId))) {
      const rebate = asked.findIndex((v) => v.kind === 'REBATE');
      if (rebate >= 0) throw ValidationFailedError.field(`vouchers[${rebate}].voucherNo`, 'Cash rebates come from the cash rebate list, which this company does not use.');
      return asked.map((v) => ({ ...v, kind: 'VOUCHER', packageCode: null }));
    }
    const nos = [...new Set(asked.map((v) => cleanVoucherNo(v.voucherNo)))];
    const rows = await this.prisma.salVoucher.findMany({ where: { tenantId: ctx.tenantId, voucherNo: { in: nos } } });
    const uses = await this.uses(ctx.tenantId, nos, order?.id);
    const listed: ListedVoucher[] = rows.map((r) => ({
      voucherNo: r.voucherNo, description: r.description, amount: r.amount, validFrom: iso(r.validFrom), validUntil: r.validUntil ? iso(r.validUntil) : null, maxUses: r.maxUses, uses: uses.get(r.voucherNo) ?? 0,
      kind: r.kind as VoucherKind, areaCodes: listOf(r.areaCodes), branchCodes: listOf(r.branchCodes), packageCodes: listOf(r.packageCodes),
    }));
    const { vouchers, errors } = fromList(asked, listed, order?.vouchers ?? [], orderDate, facts);
    if (errors.length) throw new ValidationFailedError(errors);
    return vouchers;
  }

  /** The areas, branches and packages a limit names must exist (3 Dec 2026). */
  private async limitErrors(tenantId: string, f: VoucherFields): Promise<{ field: string; message: string }[]> {
    const errors: { field: string; message: string }[] = [];
    if (f.areaCodes?.length) {
      const known = new Set((await this.masterData.listAreaCodes(tenantId)).map((a) => a.code).filter(Boolean));
      const bad = f.areaCodes.filter((c) => !known.has(c));
      if (bad.length) errors.push({ field: 'areaCodes', message: `${bad.join(', ')} ${bad.length === 1 ? 'is not an area code' : 'are not area codes'}. Areas and their codes are in Core › Reference Lists.` });
    }
    if (f.branchCodes?.length) {
      const known = new Set((await this.masterData.listBranches(tenantId)).map((b) => b.code));
      const bad = f.branchCodes.filter((c) => !known.has(c));
      if (bad.length) errors.push({ field: 'branchCodes', message: `${bad.join(', ')} ${bad.length === 1 ? 'is not a branch' : 'are not branches'}.` });
    }
    if (f.packageCodes?.length) {
      const found = await Promise.all(f.packageCodes.map((c) => this.masterData.findPackage(tenantId, c)));
      const bad = f.packageCodes.filter((_c, i) => !found[i]);
      if (bad.length) errors.push({ field: 'packageCodes', message: `${bad.join(', ')} ${bad.length === 1 ? 'is not a package' : 'are not packages'} in Core.` });
    }
    return errors;
  }

  /** "Areas KL, JH · branches HQ · packages CLEAN+@2Y@ALL-IN", or empty when it has no limits. */
  private limitsText(f: Pick<VoucherFields, 'areaCodes' | 'branchCodes' | 'packageCodes'>): string {
    return [f.areaCodes && `areas ${f.areaCodes.join(', ')}`, f.branchCodes && `branches ${f.branchCodes.join(', ')}`, f.packageCodes && `packages ${f.packageCodes.join(', ')}`].filter(Boolean).join(' · ');
  }

  private fields(dto: SaveVoucherDto): VoucherFields {
    const codes = (v: string[] | null | undefined, upper = true) => (v === null || v === undefined ? null : [...new Set(v.map((x) => (upper ? x.trim().toUpperCase() : x.trim())).filter(Boolean))]);
    return {
      voucherNo: cleanVoucherNo(dto.voucherNo), description: dto.description.trim(), amount: dto.amount.trim(), validFrom: dto.validFrom, validUntil: dto.validUntil || null, maxUses: dto.maxUses ?? null,
      kind: dto.kind === 'REBATE' ? 'REBATE' : 'VOUCHER', areaCodes: codes(dto.areaCodes), branchCodes: codes(dto.branchCodes), packageCodes: codes(dto.packageCodes, false),
    };
  }

  private data(f: VoucherFields) {
    return {
      voucherNo: f.voucherNo, description: f.description, amount: dec(f.amount), validFrom: day(f.validFrom), validUntil: f.validUntil ? day(f.validUntil) : null, maxUses: f.maxUses,
      kind: f.kind, areaCodes: joinList(f.areaCodes), branchCodes: joinList(f.branchCodes), packageCodes: joinList(f.packageCodes),
    };
  }

  private datesText(f: { validFrom: string; validUntil: string | null }): string {
    return `${f.validFrom} to ${f.validUntil ?? 'no end'}`;
  }

  private async load(ctx: RequestContext, id: string): Promise<SalVoucher> {
    const v = await this.prisma.salVoucher.findFirst({ where: { id, tenantId: ctx.tenantId } });
    if (!v) throw new NotFoundError('Voucher');
    return v;
  }

  private async bump(tx: Tx, ctx: RequestContext, id: string, version: number, data: Partial<ReturnType<VouchersService['data']>>) {
    const r = await tx.salVoucher.updateMany({ where: { id, tenantId: ctx.tenantId, version }, data: { ...data, version: { increment: 1 }, updatedBy: ctx.user.code } });
    if (r.count === 0) throw new StaleVersionError();
  }

  private log(tx: Tx, ctx: RequestContext, v: Pick<SalVoucher, 'id' | 'voucherNo'>, action: string, message: string) {
    return this.activity.log(tx, ctx, { entityType: SAL_ENTITY.VOUCHER, entityId: v.id, docNo: v.voucherNo, action, message, comment: null });
  }
}

/**
 * Which orders hold a voucher (4 Dec 2026): not cancelled, not closed by a cancel order with nothing delivered, and,
 * unless `drafts`, not a draft that was never released (a revision in draft still holds it).
 */
function usingOrder(drafts: boolean): Prisma.SalSalesOrderWhereInput {
  return {
    AND: [
      { status: { not: 'CANCELLED' } },
      { NOT: { balanceCancelled: true, lines: { none: { deliveredQty: { gt: 0 } } } } },
      ...(drafts ? [] : [{ NOT: { status: 'DRAFT' as const, releasedAt: null } }]),
    ],
  };
}
