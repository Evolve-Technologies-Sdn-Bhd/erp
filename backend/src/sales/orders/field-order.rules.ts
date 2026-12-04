/**
 * The field sales order form (1 Dec 2026, a client's sales order slide; the user's choices), on with the Sales Flow
 * switch *Field sales order form* (S34), and Sales Types, which every company may keep. Pure functions.
 *
 * - The order date is the day the order is first saved, never picked; a revision keeps it.
 * - A second preferred installation date, as the customer's second choice.
 * - Payment status is what the customer says at order time (Paid, Partially paid, Unpaid); the verified official receipts
 *   stay the truth about what is paid.
 * - Once a company keeps Sales Types, an order needs one to be released.
 */
import type { FieldError } from '../../platform/http/errors';

/** The order date: with the field order form, the day the order was first saved (today on create, as it was after). */
export function fieldOrderDate(on: boolean, today: string, sent: string | undefined, saved: string | null): string {
  if (on) return saved ?? today;
  return sent ?? saved ?? today;
}

/** The second preferred date: installation only, never before the order date, and not the same day as the first. */
export function secondDateErrors(p: { installOption: string | null; date1: string | null; date2: string | null; docDate: string }): FieldError[] {
  if (!p.date2) return [];
  if (p.installOption !== 'INSTALLATION') return [{ field: 'installDate2', message: 'A second preferred date is only for an installation.' }];
  if (!p.date1) return [{ field: 'installDate2', message: 'Pick the first preferred date before the second.' }];
  if (p.date2 < p.docDate) return [{ field: 'installDate2', message: 'The second preferred date cannot be before the order date.' }];
  if (p.date2 === p.date1) return [{ field: 'installDate2', message: 'The second preferred date is the same as the first. Pick another day, or leave it empty.' }];
  return [];
}

/** Morning or afternoon for a preferred installation date (3 Dec 2026): 12 noon divides them, by when the slot starts. */
export const INSTALL_PERIODS = ['MORNING', 'AFTERNOON'] as const;
export const INSTALL_PERIOD_LABEL: Record<string, string> = { MORNING: 'Morning', AFTERNOON: 'Afternoon' };

/** A time of day goes with its date, for an installation only. */
export function periodErrors(p: { installOption: string | null; date1: string | null; period1: string | null; date2: string | null; period2: string | null }): FieldError[] {
  const errors: FieldError[] = [];
  for (const [field, date, period, which] of [['installPeriod', p.date1, p.period1, 'preferred'], ['installPeriod2', p.date2, p.period2, 'second preferred']] as const) {
    if (!period) continue;
    if (p.installOption !== 'INSTALLATION') errors.push({ field, message: 'Morning or afternoon is only for an installation.' });
    else if (!date) errors.push({ field, message: `Pick the ${which} date before morning or afternoon.` });
  }
  return errors;
}

/** Payment status as the customer says it at order time; with the field order form the words are the client's. */
export const FIELD_PAYMENT_LABEL: Record<string, string> = { PAID: 'Paid', DEPOSIT: 'Partially paid (deposit)', LATER: 'Unpaid', COD: 'Unpaid (cash on delivery)' };

/** The palette a Sales Type's chip is drawn in (the colours live in the theme). */
export const SALES_TYPE_COLORS = ['blue', 'green', 'orange', 'purple', 'teal', 'pink', 'amber', 'red', 'slate'] as const;
export type SalesTypeColor = (typeof SALES_TYPE_COLORS)[number];

/** Codes are capitals, digits and dashes, from the name when none is typed: "Bulk Purchase" → BULK-PURCHASE. */
export function salesTypeCode(name: string, typed?: string | null): string {
  const raw = (typed?.trim() || name).toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return raw.slice(0, 20);
}

/** Once the company keeps active Sales Types, a release needs one of them. */
export function salesTypeRefusal(activeCodes: string[], code: string | null): string | null {
  if (!activeCodes.length) return null;
  if (!code) return 'Pick the sales type before releasing the order.';
  if (!activeCodes.includes(code)) return `Sales type ${code} is not in use any more. Pick another before releasing.`;
  return null;
}
