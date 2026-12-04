/**
 * What the Planning Board's cards say (3 Dec 2026, the client's feedback): the goods in short, the time of day the
 * customer asks for, and whether a slot suits it. Pure functions.
 */

export const PERIOD_LABEL: Record<string, string> = { MORNING: 'Morning', AFTERNOON: 'Afternoon' };

/** 12 noon divides morning and afternoon, counted by when the slot starts (an 11 AM – 1 PM slot is a morning one). */
export const NOON = 720;
export const periodOfSlot = (start: number): 'MORNING' | 'AFTERNOON' => (start < NOON ? 'MORNING' : 'AFTERNOON');

/** Whether a slot suits the time of day asked for; true when nothing was asked. Never blocks: the board only marks it. */
export const slotSuits = (start: number, period: string | null | undefined): boolean => !period || periodOfSlot(start) === period;

/** "CLEAN+@2Y@ALL-IN", "CLEAN+@2Y@ALL-IN ×2 · FILTER-A": packages once each with their sets, then items not in a package. */
export function goodsText(items: { itemCode: string; qty: { toString(): string }; packageCode: string | null }[], packageSets: Map<string, number> = new Map()): string {
  const packages = [...new Set(items.map((i) => i.packageCode).filter((p): p is string => Boolean(p)))];
  const loose = items.filter((i) => !i.packageCode);
  const qty = (n: number) => (n > 1 ? ` ×${n}` : '');
  return [
    ...packages.map((p) => `${p}${qty(packageSets.get(p) ?? 1)}`),
    ...loose.map((i) => `${i.itemCode}${qty(Number(i.qty.toString()))}`),
  ].join(' · ');
}
