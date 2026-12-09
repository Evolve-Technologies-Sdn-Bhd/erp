import { Injectable } from '@nestjs/common';
import { OrderPayable } from '../shared/order-payable.service';
import { ClockService } from '../../platform/clock/clock.service';
import type { RequestContext } from '../../platform/context/request-context';
import { dec, toMoney } from '../../platform/http/decimal';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { orderPayment } from '../receipts/receipt.rules';
import { paidOn, perAgent, perGroup } from './paid-orders.rules';
import { iso, ReportFilters } from './report-filters';
import { monthRange } from './report.rules';
import type { OrderReportFilter } from './reports.query';

/** A verified receipt's day in the business timezone (UTC+8, no summer time). */
const dayVerified = (d: Date) => new Date(d.getTime() + 8 * 3_600_000).toISOString().slice(0, 10);

/** S05 · Fully paid orders (phase 5): what a month's commission is worked out from, per salesperson. */
@Injectable()
export class PaidOrdersQuery {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly filters: ReportFilters,
    private readonly payable: OrderPayable,
  ) {}

  /**
   * Only the month's fully paid count and totals, as `report` counts them, for the Sales home on the phone. It looks
   * only at orders with a receipt verified that month (an order is fully paid on the day its last receipt is verified),
   * never at every order (8 Dec 2026: tens of thousands of orders brought over from an old system).
   */
  async paidInMonth(ctx: RequestContext, filter: { period: string; branch?: string; agent?: string }) {
    const tenantId = ctx.tenantId;
    const { from, to } = monthRange(filter.period);
    // The month in the business timezone (UTC+8), as dayVerified counts it.
    const start = new Date(new Date(`${from}T00:00:00.000Z`).getTime() - 8 * 3_600_000);
    const end = new Date(new Date(`${to}T00:00:00.000Z`).getTime() + 16 * 3_600_000);
    const inMonth = await this.prisma.salReceipt.findMany({ where: { tenantId, status: 'VERIFIED', verifiedAt: { gte: start, lt: end } }, select: { salesOrderId: true } });
    const ids = [...new Set(inMonth.map((r) => r.salesOrderId))];
    const none = { count: 0, beforeTax: toMoney(dec(0)), total: toMoney(dec(0)) };
    if (!ids.length) return none;
    const orders = await this.prisma.salSalesOrder.findMany({
      where: { tenantId, id: { in: ids }, status: { in: ['RELEASED', 'PARTIAL', 'DONE'] }, ...(filter.branch && { branchCode: filter.branch }), ...(filter.agent && { agentCode: filter.agent }) },
      select: { id: true, subtotal: true, discountTotal: true, voucherTotal: true, total: true },
    });
    if (!orders.length) return none;
    const [receipts, payable] = await Promise.all([
      this.prisma.salReceipt.findMany({ where: { tenantId, status: 'VERIFIED', salesOrderId: { in: orders.map((o) => o.id) } }, select: { salesOrderId: true, amount: true, verifiedAt: true } }),
      this.payable.of(tenantId, orders.map((o) => ({ id: o.id, total: o.total, beforeTax: o.subtotal.sub(o.discountTotal).sub(o.voucherTotal) }))),
    ]);
    let count = 0, beforeTax = dec(0), total = dec(0);
    for (const o of orders) {
      const got = receipts.filter((r) => r.salesOrderId === o.id && r.verifiedAt).map((r) => ({ amount: r.amount, verifiedOn: dayVerified(r.verifiedAt!) }));
      const owed = payable.get(o.id) ?? { total: o.total, beforeTax: o.subtotal.sub(o.discountTotal).sub(o.voucherTotal) };
      const paid = paidOn(owed.total, got);
      if (paid && paid >= from && paid <= to) { count++; beforeTax = beforeTax.add(owed.beforeTax); total = total.add(owed.total); }
    }
    return { count, beforeTax: toMoney(beforeTax), total: toMoney(total) };
  }

  async report(ctx: RequestContext, filter: OrderReportFilter) {
    const tenantId = ctx.tenantId;
    const period = filter.period ?? this.clock.today().slice(0, 7);
    const { from, to } = monthRange(period);
    const { options, inGroup } = await this.filters.load(tenantId, filter.group);
    // Orders brought over from an old system (8 Dec 2026, tens of thousands) take no receipts here: read them only when
    // one of their receipts was verified in the month shown, never all of them.
    const start = new Date(new Date(`${from}T00:00:00.000Z`).getTime() - 8 * 3_600_000);
    const end = new Date(new Date(`${to}T00:00:00.000Z`).getTime() + 16 * 3_600_000);
    const paidInPeriod = [...new Set((await this.prisma.salReceipt.findMany({
      where: { tenantId, status: 'VERIFIED', verifiedAt: { gte: start, lt: end } }, select: { salesOrderId: true },
    })).map((r) => r.salesOrderId))];
    const orders = await this.prisma.salSalesOrder.findMany({
      where: {
        tenantId, status: { in: ['RELEASED', 'PARTIAL', 'DONE'] }, OR: [{ isMigrated: false }, { id: { in: paidInPeriod } }],
        ...(filter.branch && { branchCode: filter.branch }), ...(filter.agent && { agentCode: filter.agent }), ...(filter.salesGroup && { salesGroup: filter.salesGroup }),
      },
      select: { id: true, docNo: true, docDate: true, customerCode: true, customerName: true, agentCode: true, agentName: true, salesGroup: true, branchCode: true, subtotal: true, discountTotal: true, voucherTotal: true, total: true, balanceCancelled: true },
    });
    const receipts = await this.prisma.salReceipt.findMany({
      where: { tenantId, status: 'VERIFIED', ...(orders.length <= 5000 && { salesOrderId: { in: orders.map((o) => o.id) } }) },
      select: { salesOrderId: true, amount: true, verifiedAt: true },
    });
    const payable = await this.payable.of(tenantId, orders.map((o) => ({ id: o.id, total: o.total, beforeTax: o.subtotal.sub(o.discountTotal).sub(o.voucherTotal) })));
    const byOrder = new Map<string, { amount: (typeof receipts)[number]['amount']; verifiedOn: string }[]>();
    for (const r of receipts) if (r.verifiedAt) byOrder.set(r.salesOrderId, [...(byOrder.get(r.salesOrderId) ?? []), { amount: r.amount, verifiedOn: dayVerified(r.verifiedAt) }]);

    const shown = orders.filter((o) => !inGroup || inGroup.has(o.customerCode)).map((o) => {
      const got = byOrder.get(o.id) ?? [];
      // What is left to pay after cancel orders (4 Dec 2026): a partly cancelled order is fully paid on what is left.
      const owed = payable.get(o.id) ?? { total: o.total, beforeTax: o.subtotal.sub(o.discountTotal).sub(o.voucherTotal) };
      return { o: { ...o, total: owed.total }, beforeTax: owed.beforeTax, paid: paidOn(owed.total, got), payment: orderPayment(owed.total, got.map((g) => ({ status: 'VERIFIED', amount: g.amount }))) };
    });
    const paid = shown.filter((x) => x.paid && x.paid >= from && x.paid <= to).sort((a, b) => a.paid!.localeCompare(b.paid!) || a.o.docNo.localeCompare(b.o.docNo));
    // Not paid in full yet: no commission until it is. A cancelled balance is left out, nobody pays it.
    const waiting = shown.filter((x) => !x.paid && !x.o.balanceCancelled && x.o.total.gt(0));
    const agents = perAgent(paid.map((x) => ({ agentCode: x.o.agentCode, agentName: x.o.agentName, beforeTax: x.beforeTax, total: x.o.total })));
    const sum = (rows: typeof shown, of: (x: (typeof shown)[number]) => (typeof shown)[number]['beforeTax']) => rows.reduce((s, x) => s.add(of(x)), dec(0));
    const months = [...new Set([...shown.flatMap((x) => (x.paid ? [x.paid.slice(0, 7)] : [])), this.clock.today().slice(0, 7)])].sort().reverse();

    return {
      period, periods: months,
      kpis: {
        paid: { count: paid.length, beforeTax: toMoney(sum(paid, (x) => x.beforeTax)), total: toMoney(sum(paid, (x) => x.o.total)) },
        agents: { count: agents.length },
        deposit: { count: waiting.filter((x) => x.payment.status === 'DEPOSIT').length, amount: toMoney(sum(waiting.filter((x) => x.payment.status === 'DEPOSIT'), (x) => x.o.total.sub(x.payment.verified))) },
        unpaid: { count: waiting.filter((x) => x.payment.status === 'UNPAID').length, amount: toMoney(sum(waiting.filter((x) => x.payment.status === 'UNPAID'), (x) => x.o.total)) },
      },
      byAgent: agents.map((a) => ({ agentCode: a.agentCode, agentName: a.agentName, count: a.count, beforeTax: toMoney(a.beforeTax), total: toMoney(a.total) })),
      /** Per salesman group the orders kept (3 Dec 2026); orders without one as "No group". */
      byGroup: perGroup(paid.map((x) => ({ salesGroup: x.o.salesGroup, beforeTax: x.beforeTax, total: x.o.total }))).map((g) => ({ salesGroup: g.salesGroup, count: g.count, beforeTax: toMoney(g.beforeTax), total: toMoney(g.total) })),
      rows: paid.map((x) => ({
        id: x.o.id, docNo: x.o.docNo, docDate: iso(x.o.docDate)!, paidOn: x.paid!, customerName: x.o.customerName, agentCode: x.o.agentCode, agentName: x.o.agentName, salesGroup: x.o.salesGroup, branchCode: x.o.branchCode,
        beforeTax: toMoney(x.beforeTax), total: toMoney(x.o.total),
      })),
      totals: { beforeTax: toMoney(sum(paid, (x) => x.beforeTax)), total: toMoney(sum(paid, (x) => x.o.total)) },
      filters: options,
      footnote: 'An order counts in the month its verified official receipts reach its total. Before tax is after discounts and vouchers. Orders with a deposit or no payment earn nothing yet.',
    };
  }
}
