import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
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
import { branchesInView } from '../../platform/scope/data-scope';
import { OUTCOMES, quoteOutcome, type QuoteOutcome } from '../reports/conversion.rules';
import { SALES_PERMISSIONS as P } from '../sales.permissions';
import { InvoicePayments } from '../shared/invoice-payments.service';
import { ReceivablesService } from '../shared/receivables.service';
import { SAL_ROLE } from '../shared/sales.constants';
import { winRate } from './chart.rules';
import { approvalKind, KIND_CHIP, lineValue, shortReason } from './dashboard.rules';
import { OPEN_ORDER_STATUSES, SalesDashboardService } from './dashboard.service';

type Money = Prisma.Decimal;
const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const STATUS_LABEL: Record<(typeof OPEN_ORDER_STATUSES)[number], string> = { DRAFT: 'Draft', PENDING_APPROVAL: 'Pending approval', RELEASED: 'Released', PARTIAL: 'Partial' };
const TOP = 5;
/** The aging buckets' colours on a donut: not yet due grey, overdue amber, long overdue red. */
const AGING_TONE = { muted: 'muted', warning: 'warning', danger: 'bad' } as const;
/** "INDOOR" → "Indoor", "FREE GIFT" → "Free gift". */
const groupLabel = (code: string) => (code ? code.charAt(0).toUpperCase() + code.slice(1).toLowerCase() : 'No group');

/** The Sales Manager's board (12 columns, rows of 88px): the month, then who and what, then where the money is. */
const DEFAULT_GRID: GridItem[] = [
  { key: 'sales.by_month', x: 0, y: 0, w: 8, h: 4 },
  { key: 'sales.month_target', x: 8, y: 0, w: 4, h: 4 },
  { key: 'sales.ordered_by_agent', x: 0, y: 4, w: 4, h: 4 },
  { key: 'sales.by_item_group', x: 4, y: 4, w: 4, h: 4 },
  { key: 'sales.quotation_outcomes', x: 8, y: 4, w: 4, h: 4 },
  { key: 'sales.by_branch', x: 0, y: 8, w: 6, h: 4 },
  { key: 'sales.invoiced_vs_paid', x: 6, y: 8, w: 6, h: 4 },
  { key: 'sales.top_customers', x: 0, y: 12, w: 4, h: 4 },
  { key: 'sales.receivables_aging', x: 4, y: 12, w: 4, h: 4 },
  { key: 'sales.waiting_for_me', x: 8, y: 12, w: 4, h: 4 },
  { key: 'sales.recent_orders', x: 0, y: 16, w: 12, h: 5 },
];

/**
 * The Sales home's charts (SRS RPT-035 to RPT-037), registered with the platform. Every one reads through the
 * order, quotation and invoice headers, inside the person's request, so the data scopes apply (RPT-036): an agent's
 * top customers are their own.
 */
@Injectable()
export class SalesIndicators implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly dashboard: SalesDashboardService,
    private readonly receivables: ReceivablesService,
    private readonly payments: InvoicePayments,
    private readonly registry: IndicatorRegistry,
    @Inject(MASTER_DATA_PORT) private readonly masterData: MasterDataPort,
  ) {}

  onModuleInit(): void {
    this.registry.register(this.board());
  }

  private board(): IndicatorBoard {
    const view = P.VIEW;
    const toReport = { label: 'Sales by customer', to: '/sales/reports/by-customer' };
    const ranked = ['hbar', 'bar', 'donut', 'table'] as const;
    const parts = ['donut', 'hbar', 'bar', 'table'] as const;
    const months = ['bar', 'line', 'area', 'table'] as const;
    return {
      key: 'sales',
      defaults: { cols: 2, cards: DEFAULT_GRID.map((g) => g.key), grid: DEFAULT_GRID },
      indicators: [
        {
          key: 'sales.recent_orders', title: 'Recent sales orders', description: 'The latest seven sales orders, what is delivered and where each stands.',
          kind: 'table', wide: true, size: { w: 12, h: 5 }, permission: view, link: { label: 'View all', to: '/sales/orders' }, empty: 'No sales orders yet.',
          compute: (ctx) => this.recentOrders(ctx),
        },
        {
          key: 'sales.waiting_for_me', title: 'Waiting for your approval', description: 'Orders, invoices and quotations waiting for you: credit, price and discount.',
          kind: 'list', size: { w: 4, h: 4 }, permission: view, link: { label: 'Open inbox', to: '/sales/approvals' }, empty: 'Nothing is waiting for you.',
          compute: (ctx) => this.waitingForMe(ctx),
        },
        {
          key: 'sales.by_month', title: 'Sales by month', description: 'Value ordered in each of the last six months, against the six before.',
          kind: 'chart', views: [...months], size: { w: 8, h: 4 }, permission: view, link: toReport, empty: 'No sales orders in the last six months.',
          compute: (ctx) => this.byMonth(ctx),
        },
        {
          key: 'sales.month_target', title: 'This month against target', description: 'What is ordered so far this month, against the target set for it (or the month before).',
          kind: 'chart', views: ['gauge', 'number'], size: { w: 4, h: 4 }, permission: view, link: { label: 'Sales targets', to: '/sales/settings/targets' }, empty: 'No sales orders this month yet.',
          compute: (ctx) => this.monthTarget(ctx),
        },
        {
          key: 'sales.ordered_by_agent', title: 'Ordered by salesperson', description: 'What each salesperson has ordered this month.',
          kind: 'chart', views: [...ranked], size: { w: 4, h: 4 }, permission: view, empty: 'No sales orders this month yet.',
          compute: (ctx) => this.orderedByAgent(ctx),
        },
        {
          key: 'sales.by_item_group', title: 'Sales by item group', description: "This month's orders by item group, such as indoor and outdoor units.",
          kind: 'chart', views: [...parts], size: { w: 4, h: 4 }, permission: view, empty: 'No sales orders this month yet.',
          compute: (ctx) => this.byItemGroup(ctx),
        },
        {
          key: 'sales.quotation_outcomes', title: 'Quotations by outcome', description: 'Quotations sent in the last 90 days: turned into an order, still open, expired or lost.',
          kind: 'chart', views: [...parts], size: { w: 4, h: 4 }, permission: view, link: { label: 'Conversion', to: '/sales/reports/quotation-conversion' }, empty: 'No quotations sent in the last 90 days.',
          compute: (ctx) => this.quotationOutcomes(ctx),
        },
        {
          key: 'sales.by_branch', title: 'Sales by branch', description: 'Value ordered by each branch in the last six months.',
          kind: 'chart', views: [...months], size: { w: 6, h: 4 }, permission: view, empty: 'No sales orders in the last six months.',
          compute: (ctx) => this.byBranch(ctx),
        },
        {
          key: 'sales.invoiced_vs_paid', title: 'Invoiced and paid', description: 'Invoices released each month, and how much of them is paid so far.',
          kind: 'chart', views: ['bar', 'line', 'table'], size: { w: 6, h: 4 }, permission: view, link: { label: 'Invoices', to: '/sales/invoices' }, empty: 'No invoices in the last six months.',
          compute: (ctx) => this.invoicedVsPaid(ctx),
        },
        {
          key: 'sales.top_customers', title: 'Top customers', description: 'The five customers who ordered the most this month.',
          kind: 'chart', views: [...ranked], size: { w: 4, h: 4 }, permission: view, link: toReport, empty: 'No sales orders this month yet.',
          compute: (ctx) => this.topCustomers(ctx),
        },
        {
          key: 'sales.top_items', title: 'Top items', description: 'The five items ordered for the most this month.',
          kind: 'chart', views: [...ranked], size: { w: 4, h: 4 }, permission: view, empty: 'No sales orders this month yet.',
          compute: (ctx) => this.topItems(ctx),
        },
        {
          key: 'sales.open_by_status', title: 'Open sales orders by status', description: 'How many open orders are draft, waiting for approval, released or partly delivered.',
          kind: 'chart', views: ['hbar', 'donut', 'bar', 'table'], size: { w: 4, h: 4 }, permission: view, link: { label: 'Sales orders', to: '/sales/orders' }, empty: 'No open sales orders.',
          compute: (ctx) => this.openByStatus(ctx),
        },
        {
          key: 'sales.receivables_aging', title: 'What customers owe, by age', description: 'Unpaid invoice balances by how far past their due date they are.',
          kind: 'chart', views: [...ranked], size: { w: 4, h: 4 }, permission: view, link: { label: 'Invoices', to: '/sales/invoices' }, empty: 'No unpaid invoices.',
          compute: (ctx) => this.receivablesAging(ctx),
        },
      ],
    };
  }

  /** This month's orders that count as ordered: drafts and orders waiting for approval included, cancelled and migrated left out (as S05). */
  private thisMonth(ctx: RequestContext) {
    const month = monthRange(this.clock.today());
    return { month, where: this.orderedIn(ctx, month.month) };
  }

  /** Orders that count as ordered in a month (as S05). */
  private orderedIn(ctx: RequestContext, month: string) {
    const { from, to } = monthDates(month);
    return { tenantId: ctx.tenantId, revision: 0, isMigrated: false, status: { not: 'CANCELLED' as const }, docDate: { gte: from, lte: to } };
  }

  private async recentOrders(ctx: RequestContext): Promise<IndicatorResult> {
    const orders = await this.prisma.salSalesOrder.findMany({
      where: { tenantId: ctx.tenantId, revision: 0 },
      include: { lines: { select: { orderedQty: true, deliveredQty: true } } },
      orderBy: [{ docDate: 'desc' }, { docNo: 'desc' }],
      take: 7,
    });
    return {
      data: {
        kind: 'table',
        columns: [
          { key: 'no', label: 'SO no' },
          { key: 'customer', label: 'Customer' },
          { key: 'total', label: 'Total (RM)', num: true },
          { key: 'delivered', label: 'Delivered' },
          { key: 'status', label: 'Status' },
        ],
        rows: orders.map((o) => ({
          id: o.id,
          cells: {
            no: { text: o.docNo, strong: true, ...(!o.isMigrated && { to: `/sales/orders/${o.id}` }) },
            customer: { text: o.customerName },
            total: { money: toMoney(o.total) },
            delivered: {
              progress: { done: toQty(o.lines.reduce((s, l) => s.add(l.deliveredQty), dec(0))), of: toQty(o.lines.reduce((s, l) => s.add(l.orderedQty), dec(0))) },
            },
            status: { chip: { status: o.status, ...(o.balanceCancelled && { label: 'Balance cancelled' }) } },
          },
        })),
      },
    };
  }

  private async waitingForMe(ctx: RequestContext): Promise<IndicatorResult> {
    const waiting = await this.dashboard.waitingForMe(ctx);
    return {
      data: {
        kind: 'list',
        items: waiting.map((w) => {
          const kind = approvalKind(w.entityType, w.steps.find((s) => s.stepNo === w.currentStep)?.approverRole ?? null, w.reason);
          return {
            id: w.id,
            title: `${w.docNo} · ${w.title.split(' · ')[1] ?? ''}`,
            sub: shortReason(kind, w.reason),
            chip: { status: kind, ...KIND_CHIP[kind] },
            to: `/sales/approvals?id=${w.id}`,
          };
        }),
      },
    };
  }

  private async orderedByAgent(ctx: RequestContext): Promise<IndicatorResult> {
    const { month, where } = this.thisMonth(ctx);
    const orders = await this.prisma.salSalesOrder.findMany({ where, select: { agentCode: true, agentName: true, total: true } });
    const t = new Tally();
    for (const o of orders) t.add(o.agentCode, o.agentName, o.total);
    const rows = t.ranked();
    return { month: month.month, data: chart('money', 'Ordered', rows.map((r) => r.label), [{ name: 'Ordered', data: rows.map((r) => r.value) }]) };
  }

  private async byMonth(ctx: RequestContext): Promise<IndicatorResult> {
    const today = this.clock.today();
    const months = lastMonths(today, 6);
    const before = lastMonths(`${monthBefore(months[0]!)}-01`, 6);
    const orders = await this.prisma.salSalesOrder.findMany({
      where: { tenantId: ctx.tenantId, revision: 0, status: { not: 'CANCELLED' }, docDate: { gte: monthDates(before[0]!).from, lte: monthRange(today).to } },
      select: { docDate: true, total: true, isMigrated: true },
    });
    const rows = orders.map((o) => ({ docDate: o.docDate, value: o.total }));
    return {
      data: chart('money', 'Ordered', months, [{ name: 'Ordered', data: byMonth(rows, months) }], {
        // Nothing ordered before: no change to show, rather than "New".
        previous: sum(byMonth(rows, before)).isZero() ? null : toMoney(sum(byMonth(rows, before))),
        compareText: 'the six months before',
        better: 'up',
        dateAxis: true,
        average: true,
      }),
      ...(orders.some((o) => o.isMigrated) && { note: 'Includes orders brought over from the old system. Cancelled orders are left out.' }),
    };
  }

  private async monthTarget(ctx: RequestContext): Promise<IndicatorResult> {
    const month = this.clock.today().slice(0, 7);
    const isAgent = ctx.user.roles.includes(SAL_ROLE.AGENT);
    const [now, prev, targets] = await Promise.all([
      this.prisma.salSalesOrder.aggregate({ where: this.orderedIn(ctx, month), _sum: { total: true } }),
      this.prisma.salSalesOrder.aggregate({ where: this.orderedIn(ctx, monthBefore(month)), _sum: { total: true } }),
      // A salesperson is measured against their own share; anyone else against their branches' targets.
      this.prisma.salTarget.findMany({
        where: { tenantId: ctx.tenantId, month, amount: { not: null }, ...(isAgent ? { agentCode: ctx.user.code } : { agentCode: '', branchCode: { in: branchesInView(ctx) } }) },
        select: { amount: true },
      }),
    ]);
    const target = targets.length ? sum(targets.map((t) => t.amount!)) : null;
    const before = prev._sum.total ?? dec(0);
    return {
      month,
      data: {
        ...chart('money', 'Ordered this month', [], []),
        total: toMoney(now._sum.total),
        // Nothing ordered the month before: no change to show, rather than "New".
        previous: before.isZero() ? null : toMoney(before),
        compareText: 'the month before',
        better: 'up',
        target: target ? toMoney(target) : null,
      },
      ...(!target && {
        note: before.isZero()
          ? 'No target is set for this month and nothing was ordered the month before, so the ring runs to a round figure. Targets are set in Sales Targets.'
          : 'No target is set for this month, so it is measured against the month before. Targets are set in Sales Targets.',
      }),
    };
  }

  private async byItemGroup(ctx: RequestContext): Promise<IndicatorResult> {
    const { month, where } = this.thisMonth(ctx);
    // Through the order headers, so the data scopes apply to the lines too.
    const orders = await this.prisma.salSalesOrder.findMany({
      where,
      select: { lines: { select: { itemCode: true, orderedQty: true, unitPrice: true, discountPct: true, taxRate: true } } },
    });
    const lines = orders.flatMap((o) => o.lines);
    const items = lines.length ? await this.masterData.findItems(ctx.tenantId, [...new Set(lines.map((l) => l.itemCode))]) : [];
    const groupOf = new Map(items.map((i) => [i.code, i.itemGroup]));
    const t = new Tally();
    for (const l of lines) {
      const g = groupOf.get(l.itemCode) ?? '';
      t.add(g, groupLabel(g), lineValue(l, l.orderedQty));
    }
    const rows = t.ranked().filter((r) => !r.value.isZero());
    return { month: month.month, data: chart('money', 'Ordered', rows.map((r) => r.label), [{ name: 'Ordered', data: rows.map((r) => r.value) }]) };
  }

  private async quotationOutcomes(ctx: RequestContext): Promise<IndicatorResult> {
    const today = this.clock.today();
    const from = new Date(Date.parse(`${today}T00:00:00Z`) - 89 * 86_400_000);
    // Every revision is a row; the latest tells how the quotation ended (SUPERSEDED rows are the older ones).
    const quotes = await this.prisma.salQuotation.findMany({
      where: { tenantId: ctx.tenantId, status: { not: 'SUPERSEDED' }, docDate: { gte: from } },
      select: { status: true, revision: true, validUntil: true },
    });
    const counts: Record<QuoteOutcome, number> = { WON: 0, OPEN: 0, EXPIRED: 0, LOST: 0 };
    for (const q of quotes) {
      const o = quoteOutcome({ status: q.status, revision: q.revision, validUntil: iso(q.validUntil) }, today);
      if (o) counts[o] += 1;
    }
    const sent = counts.WON + counts.OPEN + counts.EXPIRED + counts.LOST;
    const rate = winRate(counts);
    return {
      data: sent
        ? chart('count', 'Quotations', OUTCOMES.map((o) => o.label), [{ name: 'Quotations', data: OUTCOMES.map((o) => dec(counts[o.key])) }])
        : chart('count', 'Quotations', [], []),
      ...(rate !== null && { note: `${rate}% of the quotations decided turned into an order.` }),
    };
  }

  private async byBranch(ctx: RequestContext): Promise<IndicatorResult> {
    const today = this.clock.today();
    const months = lastMonths(today, 6);
    const [orders, branches] = await Promise.all([
      this.prisma.salSalesOrder.findMany({
        where: { tenantId: ctx.tenantId, revision: 0, status: { not: 'CANCELLED' }, docDate: { gte: monthDates(months[0]!).from, lte: monthRange(today).to } },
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
    return { data: chart('money', 'Ordered', months, series, { dateAxis: true, stacked: true }) };
  }

  private async invoicedVsPaid(ctx: RequestContext): Promise<IndicatorResult> {
    const today = this.clock.today();
    const months = lastMonths(today, 6);
    const invoices = await this.prisma.salInvoice.findMany({
      where: { tenantId: ctx.tenantId, status: 'RELEASED', docDate: { gte: monthDates(months[0]!).from, lte: monthRange(today).to } },
      select: { docNo: true, docDate: true, total: true },
    });
    const paid = invoices.length ? await this.payments.paid(ctx.tenantId, invoices.map((i) => i.docNo)) : new Map<string, Money>();
    const invoiced = byMonth(invoices.map((i) => ({ docDate: i.docDate, value: i.total })), months);
    const settled = byMonth(invoices.map((i) => ({ docDate: i.docDate, value: Prisma.Decimal.min(paid.get(i.docNo) ?? dec(0), i.total) })), months);
    const data = chart('money', 'Invoiced', months, [{ name: 'Invoiced', data: invoiced }, { name: 'Paid so far', data: settled }], { dateAxis: true });
    return {
      data: { ...data, total: toMoney(sum(invoiced)) },
      note: "Paid so far: what is paid today on each month's invoices, from Finance and verified receipts.",
    };
  }

  private async topCustomers(ctx: RequestContext): Promise<IndicatorResult> {
    const { month, where } = this.thisMonth(ctx);
    const orders = await this.prisma.salSalesOrder.findMany({ where, select: { customerCode: true, customerName: true, total: true } });
    const t = new Tally();
    for (const o of orders) t.add(o.customerCode, o.customerName, o.total);
    const rows = t.ranked(TOP);
    return {
      month: month.month,
      data: chart('money', 'Ordered', rows.map((r) => r.label), [{ name: 'Ordered', data: rows.map((r) => r.value) }]),
      note: 'Drafts and orders waiting for approval count as ordered.',
    };
  }

  private async topItems(ctx: RequestContext): Promise<IndicatorResult> {
    const { month, where } = this.thisMonth(ctx);
    // Through the order headers, so the data scopes apply to the lines too.
    const orders = await this.prisma.salSalesOrder.findMany({
      where,
      select: { lines: { select: { itemCode: true, itemName: true, orderedQty: true, unitPrice: true, discountPct: true, taxRate: true } } },
    });
    const t = new Tally();
    for (const l of orders.flatMap((o) => o.lines)) t.add(l.itemCode, `${l.itemCode} · ${l.itemName}`, lineValue(l, l.orderedQty));
    const rows = t.ranked(TOP).filter((r) => !r.value.isZero());
    return { month: month.month, data: chart('money', 'Ordered', rows.map((r) => r.label), [{ name: 'Ordered', data: rows.map((r) => r.value) }]) };
  }

  private async openByStatus(ctx: RequestContext): Promise<IndicatorResult> {
    const orders = await this.prisma.salSalesOrder.findMany({
      where: { tenantId: ctx.tenantId, revision: 0, status: { in: [...OPEN_ORDER_STATUSES] } },
      select: { status: true, total: true },
    });
    if (!orders.length) return { data: chart('count', 'Open orders', [], []) };
    const counts = OPEN_ORDER_STATUSES.map((status) => dec(orders.filter((o) => o.status === status).length));
    return {
      data: chart('count', 'Open orders', OPEN_ORDER_STATUSES.map((s) => STATUS_LABEL[s]), [{ name: 'Open orders', data: counts }], {
        links: OPEN_ORDER_STATUSES.map((s) => `/sales/orders?status=${statusKey(s)}`),
      }),
      note: `${toRmText(sum(orders.map((o) => o.total)))} in open orders.`,
    };
  }

  private async receivablesAging(ctx: RequestContext): Promise<IndicatorResult> {
    const today = this.clock.today();
    const open = await this.receivables.openInvoices(ctx.tenantId, today);
    if (!open.length) return { data: chart('money', 'Balance due', [], []) };
    const sums = new Map(AGING_BUCKETS.map((b) => [b.key, dec(0)]));
    for (const x of open) {
      const key = agingBucket(iso(x.invoice.dueDate), today);
      sums.set(key, sums.get(key)!.add(x.balance));
    }
    return {
      data: chart('money', 'Balance due', AGING_BUCKETS.map((b) => b.label), [{ name: 'Balance due', data: AGING_BUCKETS.map((b) => sums.get(b.key)!) }], { better: 'down', tones: AGING_BUCKETS.map((b) => AGING_TONE[b.tone]) }),
      note: `Balance due ${toRmText(sum(open.map((x) => x.balance)))} on ${plural(open.length, 'invoice', 'invoices')}, after deposits, credits and payments.`,
    };
  }
}
