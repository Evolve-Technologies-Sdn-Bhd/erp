/**
 * Small decisions behind the Purchase home cards (PurHome.html).
 */
import type { Prisma } from '@prisma/client';
import { dec, roundMoney } from '../../platform/http/decimal';

export interface WaitingOrder {
  docNo: string;
  /** YYYY-MM-DD, or null when no date was given. */
  expectedDate: string | null;
  /** A draft goods receipt exists: the goods are being counted right now. */
  beingReceived: boolean;
}

/**
 * "next due 30 Sep": the earliest expected date from today on, among orders still waiting for goods.
 * Orders already being counted (a draft receipt exists) and late orders do not count.
 */
export function nextDueDate(orders: WaitingOrder[], today: string): string | null {
  const due = orders
    .filter((o) => !o.beingReceived && o.expectedDate !== null && o.expectedDate >= today)
    .map((o) => o.expectedDate as string)
    .sort();
  return due[0] ?? null;
}

export interface BuySoonCandidate {
  itemCode: string;
  reason: 'BELOW_REORDER' | 'SALES_ORDER';
  onHand: string;
  reorderLevel: string | null;
  /** Open sales-order quantity waiting for the item. */
  salesNeed: string;
}

/**
 * How much of what is needed is on the shelf: on hand ÷ (reorder level + open sales orders). 0 means nothing is left
 * for it; the lower, the sooner it runs out.
 */
export function stockCover(c: BuySoonCandidate): Prisma.Decimal {
  const need = dec(c.reorderLevel ?? 0).add(dec(c.salesNeed));
  return need.lte(0) ? dec(0) : dec(c.onHand).div(need);
}

/**
 * "Buy soon" (PurHome): the three items closest to running out, so a sales order waiting on an empty shelf is never
 * pushed off the card by an item one below its reorder level. Listed as the card reads: below reorder level first,
 * then sales-order needs, by code.
 */
export function pickBuySoon<T extends BuySoonCandidate>(lines: T[], limit = 3): T[] {
  const byCode = (a: T, b: T) => a.itemCode.localeCompare(b.itemCode);
  const rank = (l: T) => (l.reason === 'BELOW_REORDER' ? 0 : 1);
  return [...lines]
    .sort((a, b) => stockCover(a).cmp(stockCover(b)) || byCode(a, b))
    .slice(0, limit)
    .sort((a, b) => rank(a) - rank(b) || byCode(a, b));
}

/** A quantity as people read it: "5", "12.5". */
const qty = (value: string) => dec(value).toString();

/** "5 left · reorder 20", or "0 left · SO-0001 needs 40" when sales orders are why it must be bought. */
export function buySoonNote(b: { onHand: string; reorderLevel: string | null; reason: string; salesOrders: { soNo: string; qty: string }[] }): string {
  const left = `${qty(b.onHand)} left`;
  if (b.reason === 'SALES_ORDER' && b.salesOrders.length) return `${left} · ${b.salesOrders.map((s) => `${s.soNo} needs ${qty(s.qty)}`).join(', ')}`;
  return b.reorderLevel === null ? left : `${left} · reorder ${qty(b.reorderLevel)}`;
}

/** "Perabot Kayu Timur · for SO-0003", "Cat Warna Sdn Bhd · migrated" on the recent orders card. */
export function supplierLine(o: { supplierName: string; salesOrderNo: string | null; isMigrated: boolean }): string {
  return `${o.supplierName}${o.salesOrderNo ? ` · for ${o.salesOrderNo}` : ''}${o.isMigrated ? ' · migrated' : ''}`;
}


/**
 * What is still to come on an order line, as money: the open quantity (ordered − received − cancelled, never below
 * zero) at the line's price, with its tax, rounded as a line is (Purchase rule 1).
 */
export function openValue(l: { orderedQty: Prisma.Decimal; receivedQty: Prisma.Decimal; cancelledQty: Prisma.Decimal; unitPrice: Prisma.Decimal; taxRate: Prisma.Decimal }): Prisma.Decimal {
  const open = atLeastZero(l.orderedQty.sub(l.receivedQty).sub(l.cancelledQty));
  const amount = roundMoney(open.mul(l.unitPrice));
  return amount.add(roundMoney(amount.mul(l.taxRate)));
}
const atLeastZero = (v: Prisma.Decimal) => (v.isNegative() ? dec(0) : v);
