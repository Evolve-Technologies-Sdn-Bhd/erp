import type { DeclinedGift } from '../shared/gift-event.rules';

/** A free line given on the order amount (8 Dec 2026): a gift from a gift event, not part of a package. */
export function isAmountGift(l: { lineKind: string; packageGroup: number | null; giftEventCode: string | null }): boolean {
  return l.lineKind === 'GIFT' && l.packageGroup === null && l.giftEventCode !== null;
}

/** The amount gifts an order keeps as declined, from its JSON column; anything unreadable counts as none. */
export function parseDeclinedGifts(json: string | null): DeclinedGift[] {
  if (!json) return [];
  try {
    const rows = JSON.parse(json) as unknown;
    return Array.isArray(rows)
      ? rows.filter((r): r is DeclinedGift => typeof r?.code === 'string' && typeof r?.reason === 'string').map((r) => ({ code: r.code, name: String(r.name ?? r.code), reason: r.reason }))
      : [];
  } catch {
    return [];
  }
}
