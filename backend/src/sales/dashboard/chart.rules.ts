import type { Prisma } from '@prisma/client';
import { dec } from '../../platform/http/decimal';
import { monthOf } from '../../platform/indicators/indicator.rules';
import type { QuoteOutcome } from '../reports/conversion.rules';

/** How the Sales home's charts add their numbers up (RPT-037). Pure: money stays Decimal until it is sent. */

type Money = Prisma.Decimal;

/** A value per key, keeping the first label seen and how many rows made it. */
export class Tally {
  private readonly rows = new Map<string, { label: string; value: Money; count: number }>();

  add(key: string, label: string, value: Money | number | string): void {
    const row = this.rows.get(key) ?? { label, value: dec(0), count: 0 };
    row.value = row.value.add(dec(value));
    row.count += 1;
    this.rows.set(key, row);
  }

  /** Largest first, ties by label; `top` keeps the first n. */
  ranked(top?: number): { key: string; label: string; value: Money; count: number }[] {
    const all = [...this.rows].map(([key, r]) => ({ key, ...r })).sort((a, b) => b.value.cmp(a.value) || a.label.localeCompare(b.label));
    return top === undefined ? all : all.slice(0, top);
  }

  get size(): number {
    return this.rows.size;
  }
}

/** Each month's sum, in the order of `months` ("2026-06" …); rows outside them are left out. */
export function byMonth(rows: { docDate: Date; value: Money }[], months: string[]): Money[] {
  const sums = new Map(months.map((m) => [m, dec(0)]));
  for (const r of rows) {
    const m = monthOf(r.docDate);
    if (sums.has(m)) sums.set(m, sums.get(m)!.add(r.value));
  }
  return months.map((m) => sums.get(m)!);
}

export function sum(values: Money[]): Money {
  return values.reduce((t, v) => t.add(v), dec(0));
}

/** The month before "2026-09": "2026-08". */
export function monthBefore(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
}

/** The first and last day of a month, as stored dates. */
export function monthDates(month: string): { from: Date; to: Date } {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return { from: new Date(Date.UTC(y, m - 1, 1)), to: new Date(Date.UTC(y, m, 0)) };
}

/**
 * Quotations won out of those decided: turned into an order, against lost and expired. Open ones are not decided yet.
 * Null when none is decided.
 */
export function winRate(counts: Record<QuoteOutcome, number>): number | null {
  const decided = counts.WON + counts.LOST + counts.EXPIRED;
  return decided ? Math.round((counts.WON / decided) * 100) : null;
}
