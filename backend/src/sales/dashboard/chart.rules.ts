import type { QuoteOutcome } from '../reports/conversion.rules';

/**
 * Quotations won out of those decided: turned into an order, against lost and expired. Open ones are not decided yet.
 * Null when none is decided.
 */
export function winRate(counts: Record<QuoteOutcome, number>): number | null {
  const decided = counts.WON + counts.LOST + counts.EXPIRED;
  return decided ? Math.round((counts.WON / decided) * 100) : null;
}
