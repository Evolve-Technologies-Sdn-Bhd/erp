import { Prisma } from '@prisma/client';
import type { MdGiftEvent } from '../../master-data/master-data.port';
import type { FieldError } from '../../platform/http/errors';

/**
 * Which gift events an order gets (8 Dec 2026). Each event says how it gives (with each package set, or once when the
 * order reaches an amount) and which orders it is for (Fair orders, the other orders, or all). Pure functions.
 */

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);

/** The order as the events see it: whether the company has a Fair sales type, whether this order is one, its fair. */
export interface OrderKind {
  fairTypes: boolean;
  isFair: boolean;
  fairCode: string | null;
}

/**
 * Whether an event is for this kind of order. A company with no Fair sales type has no Fair orders to tell apart,
 * so every event is for every order there, as before.
 */
export function eventForOrder(e: Pick<MdGiftEvent, 'appliesTo'>, kind: OrderKind): boolean {
  if (!kind.fairTypes || e.appliesTo === 'ALL') return true;
  return kind.isFair ? e.appliesTo === 'FAIR' : e.appliesTo === 'OTHER';
}

/**
 * The events that give their gifts with each package set. On a Fair order a Fair event gives only when it is the fair
 * the order was sold at, and until its valid date (`openFairs`, the fairs open on the order date); events for all
 * orders give by their dates. Elsewhere, the events running on the order date that are for the order.
 */
export function packageEventsFor(kind: OrderKind, running: MdGiftEvent[], openFairs: MdGiftEvent[]): MdGiftEvent[] {
  const byPackage = running.filter((e) => e.giftBy === 'PACKAGE' && eventForOrder(e, kind));
  if (!kind.fairTypes || !kind.isFair) return byPackage;
  const picked = kind.fairCode ? openFairs.find((f) => f.code === kind.fairCode && f.giftBy === 'PACKAGE' && f.appliesTo === 'FAIR') : undefined;
  return [...(picked ? [picked] : []), ...byPackage.filter((e) => e.appliesTo === 'ALL')];
}

/** The events given once on the order amount, running on the order date, for this order. */
export function amountEventsFor(kind: OrderKind, running: MdGiftEvent[]): MdGiftEvent[] {
  return running.filter((e) => e.giftBy === 'ORDER_AMOUNT' && e.minAmount && eventForOrder(e, kind));
}

export interface AmountLine {
  amount: Prisma.Decimal.Value;
  taxAmount: Prisma.Decimal.Value;
  packageCode?: string | null;
}
export interface AmountVoucher {
  amount: Prisma.Decimal.Value;
  taxAmount: Prisma.Decimal.Value;
  packageCode?: string | null;
}

/**
 * What counts toward an event's amount. All packages: the whole order, after its vouchers (before tax: the lines less
 * the vouchers; with tax: the order's total). Some packages: only those packages' lines, less the vouchers taken off
 * them.
 */
export function amountBase(
  e: Pick<MdGiftEvent, 'allPackages' | 'packageCodes' | 'amountBasis'>,
  lines: AmountLine[],
  vouchers: AmountVoucher[],
  total: Prisma.Decimal.Value,
): Prisma.Decimal {
  const withTax = e.amountBasis === 'WITH_TAX';
  if (e.allPackages && withTax) return D(total);
  const counts = (code: string | null | undefined) => e.allPackages || (code != null && e.packageCodes.includes(code));
  const sum = <T extends AmountLine | AmountVoucher>(rows: T[]) =>
    rows.filter((r) => counts(r.packageCode)).reduce((s, r) => s.add(D(r.amount)).add(withTax ? D(r.taxAmount) : 0), D(0));
  return sum(lines).sub(sum(vouchers));
}

export interface AmountGiftAnswer {
  /** The events the order reached with the highest amount: these give their gifts (unless declined). */
  reached: MdGiftEvent[];
  /** The next amount up, and how much more the order needs for it. */
  next: { event: MdGiftEvent; shortBy: Prisma.Decimal } | null;
}

/**
 * One gift per order: of the events the order reaches, only those with the highest amount give (two events with the
 * same amount both give). The next one up is what the salesperson can tell the customer about.
 */
export function amountGifts(events: MdGiftEvent[], base: (e: MdGiftEvent) => Prisma.Decimal): AmountGiftAnswer {
  const withBase = events.map((e) => ({ e, min: D(e.minAmount!), base: base(e) }));
  const reachedAll = withBase.filter((x) => x.base.gte(x.min));
  const top = reachedAll.reduce<Prisma.Decimal | null>((m, x) => (m === null || x.min.gt(m) ? x.min : m), null);
  const reached = reachedAll.filter((x) => top !== null && x.min.eq(top)).map((x) => x.e);
  const higher = withBase.filter((x) => x.base.lt(x.min) && (top === null || x.min.gt(top))).sort((a, b) => a.min.cmp(b.min) || a.e.code.localeCompare(b.e.code));
  const n = higher[0];
  return { reached, next: n ? { event: n.e, shortBy: n.min.sub(n.base) } : null };
}

export interface DeclinedGift {
  code: string;
  name: string;
  reason: string;
}

/**
 * The amount gifts the customer does not take, each with why. Only events the order gets count; a reason is needed.
 */
export function declinedAmountGifts(sent: { code: string; reason?: string | null }[], reached: MdGiftEvent[]): { declined: DeclinedGift[]; errors: FieldError[] } {
  const declined: DeclinedGift[] = [];
  const errors: FieldError[] = [];
  for (const d of sent) {
    const event = reached.find((e) => e.code === d.code.trim().toUpperCase());
    if (!event || declined.some((x) => x.code === event.code)) continue;
    const reason = (d.reason ?? '').trim();
    if (!reason) errors.push({ field: 'declinedEvents', message: `Say why the customer does not take the ${event.name} gift.` });
    else declined.push({ code: event.code, name: event.name, reason: reason.slice(0, 200) });
  }
  return { declined, errors };
}

/** "Spend RM 1,234.50 more for HYD BOOST (RM 10,000.00 or more, before tax)." */
export function nextGiftText(next: AmountGiftAnswer['next']): string | null {
  if (!next) return null;
  const rm = (v: Prisma.Decimal) => `RM ${Number(v.toFixed(2)).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const basis = next.event.amountBasis === 'WITH_TAX' ? 'with tax' : 'before tax';
  const what = next.event.allPackages ? '' : ` of ${next.event.packageCodes.join(', ')}`;
  return `Add ${rm(next.shortBy)} more${what} for ${next.event.name} (${rm(D(next.event.minAmount!))} or more, ${basis}).`;
}
