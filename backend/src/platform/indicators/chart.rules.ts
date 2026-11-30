import type { Prisma } from '@prisma/client';
import { dec, toMoney } from '../http/decimal';
import { monthOf } from './indicator.rules';
import type { ChartData, IndicatorUnit } from './indicator.types';

/** How the home charts add their numbers up (RPT-037), for every module's board. Pure: money stays Decimal until it is sent. */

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

/** Values as sent: money with two decimals, counts and quantities as they are. */
export function valueOut(unit: IndicatorUnit, v: Money): string {
  return unit === 'money' ? toMoney(v) : v.toString();
}

/** A chart's data from its categories and series; the total adds every value up. */
export function chartData(unit: IndicatorUnit, measure: string, categories: string[], series: { name: string; data: Money[] }[], extra: Partial<ChartData> = {}): ChartData {
  return {
    kind: 'chart',
    unit,
    measure,
    categories,
    series: series.map((s) => ({ name: s.name, data: s.data.map((v) => valueOut(unit, v)) })),
    total: valueOut(unit, sum(series.flatMap((s) => s.data))),
    ...extra,
  };
}
