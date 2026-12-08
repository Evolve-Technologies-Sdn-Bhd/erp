import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { payableOf } from '../receipts/receipt.rules';

/**
 * What customers still pay for on their orders (4 Dec 2026): the order total less what cancel orders took off. Official
 * receipts, the Payments card, the order list's payment filters and the Fully paid orders report all count against it,
 * so a cancelled order takes no more payments and a partly cancelled one can be fully paid.
 */
@Injectable()
export class OrderPayable {
  constructor(private readonly prisma: PrismaService) {}

  async of(tenantId: string, orders: { id: string; total: Prisma.Decimal | string; beforeTax?: Prisma.Decimal | string }[], db: Pick<Tx, 'salSalesOrderLine'> = this.prisma) {
    const out = new Map<string, ReturnType<typeof payableOf>>();
    if (!orders.length) return out;
    // Few lines are ever cancelled: for many orders (a report, a list's payment filter) read the company's cancelled lines
    // instead of naming tens of thousands of orders in one query (8 Dec 2026, after old orders were brought over).
    const many = orders.length > 500;
    const lines = await db.salSalesOrderLine.findMany({
      where: { tenantId, ...(many ? {} : { salesOrderId: { in: orders.map((o) => o.id) } }), cancelledQty: { gt: 0 } },
      select: { salesOrderId: true, orderedQty: true, cancelledQty: true, amount: true, taxAmount: true },
    });
    const byOrder = new Map<string, typeof lines>();
    for (const l of lines) byOrder.set(l.salesOrderId, [...(byOrder.get(l.salesOrderId) ?? []), l]);
    for (const o of orders) out.set(o.id, payableOf(o, byOrder.get(o.id) ?? []));
    return out;
  }

  async one(tenantId: string, order: { id: string; total: Prisma.Decimal | string }, db?: Pick<Tx, 'salSalesOrderLine'>) {
    return (await this.of(tenantId, [order], db)).get(order.id)!;
  }
}
