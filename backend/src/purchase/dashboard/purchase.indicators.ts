import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { MASTER_DATA_PORT, type MasterDataPort } from '../../master-data/master-data.port';
import { monthRange } from '../../platform/clock/clock.rules';
import { ClockService } from '../../platform/clock/clock.service';
import type { RequestContext } from '../../platform/context/request-context';
import { dec, toMoney, toQty, toRmText } from '../../platform/http/decimal';
import { statusKey } from '../../platform/http/list';
import { byMonth, chartData as chart, monthBefore, monthDates, sum, Tally } from '../../platform/indicators/chart.rules';
import { AGING_BUCKETS, agingBucket, lastMonths } from '../../platform/indicators/indicator.rules';
import { IndicatorRegistry } from '../../platform/indicators/indicator.registry';
import type { GridItem, IndicatorBoard, IndicatorResult } from '../../platform/indicators/indicator.types';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { DemandService } from '../demand/demand.service';
import { PURCHASE_PERMISSIONS as P } from '../purchase.permissions';
import { PUR_ENTITY } from '../shared/purchase.constants';
import { buySoonNote, openValue, pickBuySoon, supplierLine } from './dashboard.rules';
import { DashboardService } from './dashboard.service';

type Money = Prisma.Decimal;
const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const TOP = 5;
/** The aging buckets' colours on a donut: not yet due grey, overdue amber, long overdue red. */
const AGING_TONE = { muted: 'muted', warning: 'warning', danger: 'bad' } as const;

/** Statuses that count as committed spend: released to the supplier. */
const COMMITTED = ['RELEASED', 'PARTIAL', 'DONE'] as const;
const BY_STATUS = ['DRAFT', 'PENDING_APPROVAL', 'RELEASED', 'PARTIAL', 'DONE'] as const;
const STATUS_LABEL: Record<(typeof BY_STATUS)[number], string> = {
  DRAFT: 'Draft',
  PENDING_APPROVAL: 'Pending approval',
  RELEASED: 'Released',
  PARTIAL: 'Partially received',
  DONE: 'Done',
};
/** Supplier invoices past the draft, in the order they move. */
const INVOICE_STATUS = [
  { status: 'TO_MATCH', label: 'To match' },
  { status: 'PENDING_APPROVAL', label: 'Waiting for approval' },
  { status: 'APPROVED', label: 'Approved, not paid' },
  { status: 'REJECTED', label: 'Rejected' },
  { status: 'PAID', label: 'Paid' },
] as const;
const APPROVAL_CHIP: Record<string, string> = { [PUR_ENTITY.ORDER]: 'Purchase order', [PUR_ENTITY.INVOICE]: 'Invoice', [PUR_ENTITY.DEBIT_NOTE]: 'Debit note' };

/** The Purchasing Manager's board (12 columns, rows of 88px): spend, then who it goes to and what is still owed. */
const DEFAULT_GRID: GridItem[] = [
  { key: 'purchase.by_month', x: 0, y: 0, w: 8, h: 4 },
  { key: 'purchase.month_spend', x: 8, y: 0, w: 4, h: 4 },
  { key: 'purchase.committed_by_supplier', x: 0, y: 4, w: 4, h: 4 },
  { key: 'purchase.to_receive', x: 4, y: 4, w: 4, h: 4 },
  { key: 'purchase.invoices_by_status', x: 8, y: 4, w: 4, h: 4 },
  { key: 'purchase.by_branch', x: 0, y: 8, w: 6, h: 4 },
  { key: 'purchase.payables_aging', x: 6, y: 8, w: 6, h: 4 },
  { key: 'purchase.buy_soon', x: 0, y: 12, w: 4, h: 4 },
  { key: 'purchase.waiting_for_me', x: 4, y: 12, w: 4, h: 4 },
  { key: 'purchase.orders_by_status', x: 8, y: 12, w: 4, h: 4 },
  { key: 'purchase.recent_orders', x: 0, y: 16, w: 12, h: 5 },
];

/**
 * The Purchase home's charts (SRS RPT-035 to RPT-037), registered with the platform. Every one reads through the
 * order and invoice headers, inside the person's request, so the data scopes apply (RPT-036).
 */
@Injectable()
export class PurchaseIndicators implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly dashboard: DashboardService,
    private readonly demand: DemandService,
    private readonly registry: IndicatorRegistry,
    @Inject(MASTER_DATA_PORT) private readonly masterData: MasterDataPort,
  ) {}

  onModuleInit(): void {
    this.registry.register(this.board());
  }

  private board(): IndicatorBoard {
    const view = P.VIEW;
    const toOrders = { label: 'Purchase orders', to: '/purchase/orders' };
    const ranked = ['hbar', 'bar', 'donut', 'table'] as const;
    const parts = ['donut', 'hbar', 'bar', 'table'] as const;
    return {
      key: 'purchase',
      defaults: { cols: 2, cards: DEFAULT_GRID.map((g) => g.key), grid: DEFAULT_GRID },
      indicators: [
        {
          key: 'purchase.recent_orders', title: 'Recent purchase orders', description: 'The latest seven purchase orders, what is received and where each stands.',
          kind: 'table', wide: true, size: { w: 12, h: 5 }, permission: view, link: { label: 'View all', to: '/purchase/orders' }, empty: 'No purchase orders yet.',
          compute: (ctx) => this.recentOrders(ctx),
        },
        {
          key: 'purchase.buy_soon', title: 'Buy soon · below reorder level', description: 'Items under their reorder level or short for a sales order.',
          kind: 'list', size: { w: 4, h: 4 }, permission: view, link: { label: 'Demand list', to: '/purchase/demand' }, empty: 'Nothing needs buying right now.',
          compute: (ctx) => this.buySoon(ctx),
        },
        {
          key: 'purchase.waiting_for_me', title: 'Waiting for your approval', description: 'Purchase orders, supplier invoices and debit notes waiting for you.',
          kind: 'list', size: { w: 4, h: 4 }, permission: view, link: { label: 'Open inbox', to: '/purchase/approvals' }, empty: 'Nothing is waiting for you.',
          compute: (ctx) => this.waitingForMe(ctx),
        },
        {
          key: 'purchase.by_month', title: 'Spend by month', description: 'Released purchase orders in each of the last six months, against the six before.',
          kind: 'chart', views: ['bar', 'line', 'area', 'table'], size: { w: 8, h: 4 }, permission: view, link: toOrders, empty: 'No orders released in the last six months.',
          compute: (ctx) => this.byMonth(ctx),
        },
        {
          key: 'purchase.month_spend', title: 'Spend this month', description: 'Orders released so far this month, against the whole of the month before.',
          kind: 'chart', views: ['gauge', 'number'], size: { w: 4, h: 4 }, permission: view, link: toOrders, empty: 'No orders released this month yet.',
          compute: (ctx) => this.monthSpend(ctx),
        },
        {
          key: 'purchase.committed_by_supplier', title: 'Committed spend by supplier', description: 'Purchase orders released this month, by supplier.',
          kind: 'chart', views: [...ranked], size: { w: 4, h: 4 }, permission: view, empty: 'No orders released this month yet.',
          compute: (ctx) => this.committedBySupplier(ctx),
        },
        {
          key: 'purchase.to_receive', title: 'Still to receive, by supplier', description: 'What released orders still have to deliver, at their prices with tax.',
          kind: 'chart', views: [...ranked], size: { w: 4, h: 4 }, permission: view, link: { label: 'Goods receipts', to: '/purchase/receipts' }, empty: 'Every released order is received.',
          compute: (ctx) => this.toReceive(ctx),
        },
        {
          key: 'purchase.invoices_by_status', title: 'Supplier invoices by status', description: 'Supplier invoices to match, waiting for approval, approved, rejected and paid.',
          kind: 'chart', views: [...parts], size: { w: 4, h: 4 }, permission: view, link: { label: 'Supplier invoices', to: '/purchase/invoices' }, empty: 'No supplier invoices yet.',
          compute: (ctx) => this.invoicesByStatus(ctx),
        },
        {
          key: 'purchase.by_branch', title: 'Spend by branch', description: 'Released purchase orders by branch in the last six months.',
          kind: 'chart', views: ['bar', 'area', 'line', 'table'], size: { w: 6, h: 4 }, permission: view, empty: 'No orders released in the last six months.',
          compute: (ctx) => this.byBranch(ctx),
        },
        {
          key: 'purchase.top_items', title: 'Top items bought', description: 'The five items with the most spend on orders released this month.',
          kind: 'chart', views: [...ranked], size: { w: 4, h: 4 }, permission: view, empty: 'No orders released this month yet.',
          compute: (ctx) => this.topItems(ctx),
        },
        {
          key: 'purchase.orders_by_status', title: 'Purchase orders by status', description: 'How many orders are draft, waiting for approval, released, partly received or done.',
          kind: 'chart', views: ['hbar', 'donut', 'bar', 'table'], size: { w: 4, h: 4 }, permission: view, link: toOrders, empty: 'No purchase orders yet.',
          compute: (ctx) => this.ordersByStatus(ctx),
        },
        {
          key: 'purchase.payables_aging', title: 'What we owe suppliers, by age', description: 'Approved supplier invoices not yet paid, by how far past their due date they are.',
          kind: 'chart', views: [...ranked], size: { w: 6, h: 4 }, permission: view, link: { label: 'Supplier invoices', to: '/purchase/invoices' }, empty: 'No approved invoices waiting for payment.',
          compute: (ctx) => this.payablesAging(ctx),
        },
      ],
    };
  }

  /**
   * Released orders dated in a month, as PurHome counts committed spend: orders brought over from the old system are
   * left out, like Sales' charts of the month (the six-month chart shows them, and says so).
   */
  private committedIn(ctx: RequestContext, month: string) {
    const { from, to } = monthDates(month);
    return { tenantId: ctx.tenantId, isMigrated: false, status: { in: [...COMMITTED] }, docDate: { gte: from, lte: to } };
  }

  private committedThisMonth(ctx: RequestContext) {
    const month = monthRange(this.clock.today());
    return { month, where: this.committedIn(ctx, month.month) };
  }

  /** Suppliers' short names, for chart labels. */
  private async supplierNames(ctx: RequestContext, codes: string[]): Promise<Map<string, string>> {
    if (!codes.length) return new Map();
    const suppliers = await this.masterData.listSuppliers(ctx.tenantId, codes);
    return new Map(suppliers.map((s) => [s.code, s.shortName ?? s.name]));
  }

  private async recentOrders(ctx: RequestContext): Promise<IndicatorResult> {
    const orders = await this.prisma.purPurchaseOrder.findMany({
      where: { tenantId: ctx.tenantId, status: { not: 'CANCELLED' } },
      include: { lines: { select: { orderedQty: true, receivedQty: true } } },
      orderBy: [{ docDate: 'desc' }, { docNo: 'desc' }],
      take: 7,
    });
    return {
      data: {
        kind: 'table',
        columns: [
          { key: 'no', label: 'PO no' },
          { key: 'supplier', label: 'Supplier' },
          { key: 'total', label: 'Total (RM)', num: true },
          { key: 'received', label: 'Received' },
          { key: 'status', label: 'Status' },
        ],
        rows: orders.map((o) => ({
          id: o.id,
          cells: {
            no: { text: o.docNo, strong: true, ...(!o.isMigrated && { to: `/purchase/orders/${o.id}` }) },
            supplier: { text: supplierLine(o) },
            total: { money: toMoney(o.total) },
            received: {
              progress: { done: toQty(o.lines.reduce((s, l) => s.add(l.receivedQty), dec(0))), of: toQty(o.lines.reduce((s, l) => s.add(l.orderedQty), dec(0))) },
            },
            status: { chip: { status: o.status } },
          },
        })),
      },
    };
  }

  private async buySoon(ctx: RequestContext): Promise<IndicatorResult> {
    const lines = await this.demand.compute(ctx.tenantId);
    return {
      data: {
        kind: 'list',
        items: pickBuySoon(lines.filter((d) => d.status === 'NEEDS_BUYING')).map((d) => ({
          id: d.itemCode,
          title: `${d.itemCode} · ${d.itemName}`,
          aside: buySoonNote({ onHand: d.onHand, reorderLevel: d.reorderLevel, reason: d.reason, salesOrders: d.salesOrders }),
        })),
      },
    };
  }

  private async waitingForMe(ctx: RequestContext): Promise<IndicatorResult> {
    const waiting = await this.dashboard.waitingForMe(ctx);
    return {
      data: {
        kind: 'list',
        items: waiting.map((w) => ({
          id: w.id,
          title: w.title,
          sub: w.reason.split(' · ')[0] ?? w.reason,
          chip: { status: w.entityType, label: APPROVAL_CHIP[w.entityType] ?? 'Document', group: 'pending' as const },
          to: `/purchase/approvals?id=${w.id}`,
        })),
      },
    };
  }

  private async committedBySupplier(ctx: RequestContext): Promise<IndicatorResult> {
    const { month, where } = this.committedThisMonth(ctx);
    const [released, pending] = await Promise.all([
      this.prisma.purPurchaseOrder.findMany({ where, select: { supplierCode: true, total: true } }),
      this.prisma.purPurchaseOrder.findMany({ where: { tenantId: ctx.tenantId, status: 'PENDING_APPROVAL' }, select: { docNo: true, total: true } }),
    ]);
    const names = await this.supplierNames(ctx, [...new Set(released.map((o) => o.supplierCode))]);
    const t = new Tally();
    for (const o of released) t.add(o.supplierCode, names.get(o.supplierCode) ?? o.supplierCode, o.total);
    const rows = t.ranked();
    const pendingNote = pending.length
      ? ` ${pending.map((p) => `${p.docNo} (${toRmText(p.total)})`).join(' and ')} ${pending.length === 1 ? 'counts' : 'count'} once approved.`
      : '';
    return {
      month: month.month,
      data: chart('money', 'Committed', rows.map((r) => r.label), [{ name: 'Committed', data: rows.map((r) => r.value) }]),
      note: `Released orders only.${pendingNote}`,
    };
  }

  private async byMonth(ctx: RequestContext): Promise<IndicatorResult> {
    const today = this.clock.today();
    const months = lastMonths(today, 6);
    const before = lastMonths(`${monthBefore(months[0]!)}-01`, 6);
    const orders = await this.prisma.purPurchaseOrder.findMany({
      where: { tenantId: ctx.tenantId, status: { in: [...COMMITTED] }, docDate: { gte: monthDates(before[0]!).from, lte: monthRange(today).to } },
      select: { docDate: true, total: true, isMigrated: true },
    });
    const rows = orders.map((o) => ({ docDate: o.docDate, value: o.total }));
    const earlier = sum(byMonth(rows, before));
    return {
      data: chart('money', 'Committed', months, [{ name: 'Committed', data: byMonth(rows, months) }], {
        // Nothing released before: no change to show, rather than "New".
        previous: earlier.isZero() ? null : toMoney(earlier),
        compareText: 'the six months before',
        dateAxis: true,
        average: true,
      }),
      note: orders.some((o) => o.isMigrated) ? 'Released orders only, including those brought over from the old system.' : 'Released orders only.',
    };
  }

  private async monthSpend(ctx: RequestContext): Promise<IndicatorResult> {
    const month = this.clock.today().slice(0, 7);
    const [now, prev] = await Promise.all([
      this.prisma.purPurchaseOrder.aggregate({ where: this.committedIn(ctx, month), _sum: { total: true } }),
      this.prisma.purPurchaseOrder.aggregate({ where: this.committedIn(ctx, monthBefore(month)), _sum: { total: true } }),
    ]);
    const before = prev._sum.total ?? dec(0);
    return {
      month,
      data: { ...chart('money', 'Released this month', [], []), total: toMoney(now._sum.total), previous: before.isZero() ? null : toMoney(before), compareText: 'the month before', target: null },
      note: before.isZero()
        ? 'Purchase has no budget yet and nothing was released the month before, so the ring runs to a round figure.'
        : 'Purchase has no budget yet, so the month is measured against the month before.',
    };
  }

  private async toReceive(ctx: RequestContext): Promise<IndicatorResult> {
    // Through the order headers, so the data scopes apply to the lines too.
    const orders = await this.prisma.purPurchaseOrder.findMany({
      where: { tenantId: ctx.tenantId, status: { in: ['RELEASED', 'PARTIAL'] } },
      select: { supplierCode: true, lines: { select: { orderedQty: true, receivedQty: true, cancelledQty: true, unitPrice: true, taxRate: true } } },
    });
    const names = await this.supplierNames(ctx, [...new Set(orders.map((o) => o.supplierCode))]);
    const t = new Tally();
    for (const o of orders) t.add(o.supplierCode, names.get(o.supplierCode) ?? o.supplierCode, sum(o.lines.map(openValue)));
    const rows = t.ranked().filter((r) => !r.value.isZero());
    const shown = rows.slice(0, TOP);
    const rest = rows.slice(TOP);
    const categories = [...shown.map((r) => r.label), ...(rest.length ? ['Other'] : [])];
    const values = [...shown.map((r) => r.value), ...(rest.length ? [sum(rest.map((r) => r.value))] : [])];
    return {
      data: chart('money', 'Still to receive', categories, [{ name: 'Still to receive', data: values }]),
      ...(rows.length > 0 && { note: `On ${plural(orders.length, 'released order', 'released orders')}; cancelled balances are left out.` }),
    };
  }

  private async invoicesByStatus(ctx: RequestContext): Promise<IndicatorResult> {
    const invoices = await this.prisma.purInvoice.findMany({
      where: { tenantId: ctx.tenantId, status: { in: INVOICE_STATUS.map((s) => s.status) } },
      select: { status: true, total: true },
    });
    if (!invoices.length) return { data: chart('count', 'Supplier invoices', [], []) };
    const shown = INVOICE_STATUS.filter((s) => invoices.some((i) => i.status === s.status));
    return {
      data: chart('count', 'Supplier invoices', shown.map((s) => s.label), [{ name: 'Supplier invoices', data: shown.map((s) => dec(invoices.filter((i) => i.status === s.status).length)) }], {
        links: shown.map((s) => `/purchase/invoices?status=${statusKey(s.status)}`),
      }),
      note: `${toRmText(sum(invoices.map((i) => i.total)))} on ${plural(invoices.length, 'invoice', 'invoices')}.`,
    };
  }

  private async byBranch(ctx: RequestContext): Promise<IndicatorResult> {
    const today = this.clock.today();
    const months = lastMonths(today, 6);
    const [orders, branches] = await Promise.all([
      this.prisma.purPurchaseOrder.findMany({
        where: { tenantId: ctx.tenantId, status: { in: [...COMMITTED] }, docDate: { gte: monthDates(months[0]!).from, lte: monthRange(today).to } },
        select: { docDate: true, total: true, branchCode: true },
      }),
      this.masterData.listBranches(ctx.tenantId),
    ]);
    const nameOf = new Map(branches.map((b) => [b.code, b.name]));
    const t = new Tally();
    for (const o of orders) t.add(o.branchCode, nameOf.get(o.branchCode) ?? o.branchCode, o.total);
    const series = t.ranked().map((b) => ({
      name: b.label,
      data: byMonth(orders.filter((o) => o.branchCode === b.key).map((o) => ({ docDate: o.docDate, value: o.total })), months),
    }));
    return { data: chart('money', 'Committed', months, series, { dateAxis: true, stacked: true }) };
  }

  private async topItems(ctx: RequestContext): Promise<IndicatorResult> {
    const { month, where } = this.committedThisMonth(ctx);
    // Through the order headers, so the data scopes apply to the lines too.
    const orders = await this.prisma.purPurchaseOrder.findMany({ where, select: { lines: { select: { itemCode: true, itemName: true, amount: true, taxAmount: true } } } });
    const t = new Tally();
    for (const l of orders.flatMap((o) => o.lines)) t.add(l.itemCode, `${l.itemCode} · ${l.itemName}`, l.amount.add(l.taxAmount));
    const rows = t.ranked(TOP);
    return { month: month.month, data: chart('money', 'Spend', rows.map((r) => r.label), [{ name: 'Spend', data: rows.map((r) => r.value) }]) };
  }

  private async ordersByStatus(ctx: RequestContext): Promise<IndicatorResult> {
    const orders = await this.prisma.purPurchaseOrder.findMany({ where: { tenantId: ctx.tenantId, status: { in: [...BY_STATUS] } }, select: { status: true, total: true } });
    if (!orders.length) return { data: chart('count', 'Purchase orders', [], []) };
    return {
      data: chart('count', 'Purchase orders', BY_STATUS.map((s) => STATUS_LABEL[s]), [{ name: 'Purchase orders', data: BY_STATUS.map((s) => dec(orders.filter((o) => o.status === s).length)) }], {
        links: BY_STATUS.map((s) => `/purchase/orders?status=${statusKey(s)}`),
      }),
      note: `${toRmText(sum(orders.map((o) => o.total)))} on ${plural(orders.length, 'order', 'orders')}.`,
    };
  }

  private async payablesAging(ctx: RequestContext): Promise<IndicatorResult> {
    const today = this.clock.today();
    const invoices = await this.prisma.purInvoice.findMany({ where: { tenantId: ctx.tenantId, status: 'APPROVED', paidAt: null }, select: { dueDate: true, total: true } });
    if (!invoices.length) return { data: chart('money', 'Owed', [], []) };
    const sums = new Map<string, Money>(AGING_BUCKETS.map((b) => [b.key, dec(0)]));
    for (const i of invoices) {
      const key = agingBucket(iso(i.dueDate), today);
      sums.set(key, sums.get(key)!.add(i.total));
    }
    return {
      data: chart('money', 'Owed', AGING_BUCKETS.map((b) => b.label), [{ name: 'Owed', data: AGING_BUCKETS.map((b) => sums.get(b.key)!) }], { better: 'down', tones: AGING_BUCKETS.map((b) => AGING_TONE[b.tone]) }),
      note: `${toRmText(sum(invoices.map((i) => i.total)))} on ${plural(invoices.length, 'approved invoice', 'approved invoices')}, before debit notes and returns. Payments come with Finance.`,
    };
  }
}
