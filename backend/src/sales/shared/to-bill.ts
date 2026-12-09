import type { PrismaService } from '../../platform/prisma/prisma.service';

/**
 * The ids of the sales orders with something delivered and not invoiced yet, found from their lines (the Sales home's
 * "Delivered, not yet invoiced" card and the Open orders report).
 *
 * Orders brought over from an old system are left out (8 Dec 2026): they come over finished, delivered and invoiced, and
 * reading tens of thousands of their lines on every visit made these screens slow.
 */
export async function ordersWithSomethingToBill(prisma: PrismaService, tenantId: string): Promise<string[]> {
  const lines = await prisma.salSalesOrderLine.findMany({
    where: { tenantId, salesOrder: { isMigrated: false }, deliveredQty: { gt: prisma.salSalesOrderLine.fields.invoicedQty } },
    select: { salesOrderId: true },
  });
  return [...new Set(lines.map((l) => l.salesOrderId))];
}
