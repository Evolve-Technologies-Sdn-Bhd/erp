import type { FieldError } from '../../platform/http/errors';
import { packageStatus, type PackageStatus } from '../packages/packages.rules';

/**
 * Gift events (7 Dec 2026, a client's "EVENT ADDITIONAL"): extra free gifts on top of a package's own gift, for an
 * offer period. Pure functions; the status comes from the dates as a package's does.
 */

export type GiftEventStatus = PackageStatus;
export type GiftEventAction = 'edit' | 'end' | 'delete';

/**
 * How an event gives its gifts (8 Dec 2026): with every set of a package it is for, or once when the order reaches an
 * amount. Which orders it is for: Fair orders, the other orders, or all of them.
 */
export const GIFT_BY = ['PACKAGE', 'ORDER_AMOUNT'] as const;
export type GiftBy = (typeof GIFT_BY)[number];
export const APPLIES_TO = ['FAIR', 'OTHER', 'ALL'] as const;
export type AppliesTo = (typeof APPLIES_TO)[number];
export const AMOUNT_BASIS = ['BEFORE_TAX', 'WITH_TAX'] as const;
export type AmountBasis = (typeof AMOUNT_BASIS)[number];

export const GIFT_BY_LABEL: Record<GiftBy, string> = { PACKAGE: 'With each package set', ORDER_AMOUNT: 'When the order reaches an amount' };
export const APPLIES_TO_LABEL: Record<AppliesTo, string> = { FAIR: 'Fair orders', OTHER: 'Other orders (not Fair)', ALL: 'All orders' };
export const AMOUNT_BASIS_LABEL: Record<AmountBasis, string> = { BEFORE_TAX: 'before tax', WITH_TAX: 'with tax' };

/** "RM 10,000.00 or more, before tax", or null for an event given per package. */
export function amountText(e: { giftBy: string; minAmount: string | null; amountBasis: string | null }): string | null {
  if (e.giftBy !== 'ORDER_AMOUNT' || !e.minAmount) return null;
  const n = Number(e.minAmount).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `RM ${n} or more, ${AMOUNT_BASIS_LABEL[(e.amountBasis as AmountBasis) ?? 'BEFORE_TAX'] ?? 'before tax'}`;
}

/** Scheduled before its first day, ended after its last day, running in between. */
export function giftEventStatus(e: { runsFrom: string; runsUntil: string | null }, today: string): GiftEventStatus {
  return packageStatus({ ...e, endedOn: null }, today);
}

/**
 * Dates in order, at least one gift, and the packages it is for. The valid date (7 Dec 2026, a client's fairs: Start,
 * End and Valid) is the last day an order can still pick the event as its fair; never before its last day.
 */
export function eventErrors(e: {
  runsFrom: string; runsUntil: string | null; validUntil?: string | null; allPackages: boolean; packageCount: number; giftCount: number;
  giftBy?: string; appliesTo?: string; minAmount?: string | null; amountBasis?: string | null;
}): FieldError[] {
  const errors: FieldError[] = [];
  const giftBy = e.giftBy ?? 'PACKAGE';
  if (e.runsUntil && e.runsUntil < e.runsFrom) errors.push({ field: 'runsUntil', message: 'Runs until cannot be before Runs from.' });
  // A valid date is a fair's (7 Dec 2026): picked on a Fair order after its last day. Other events end on Runs until.
  if (e.validUntil && (giftBy !== 'PACKAGE' || (e.appliesTo ?? 'FAIR') !== 'FAIR')) {
    errors.push({ field: 'validUntil', message: 'Valid until is only for fairs: events given with each package set on Fair orders. Leave it empty.' });
  } else if (e.validUntil && e.validUntil < (e.runsUntil ?? e.runsFrom)) errors.push({ field: 'validUntil', message: e.runsUntil ? 'Valid until cannot be before Runs until.' : 'Valid until cannot be before Runs from.' });
  if (e.giftCount < 1) errors.push({ field: 'gifts', message: 'Add the gift the event gives.' });
  if (!e.allPackages && e.packageCount < 1) {
    errors.push({ field: 'packageCodes', message: giftBy === 'ORDER_AMOUNT' ? 'Pick the packages whose amount counts, or choose All packages to count the whole order.' : 'Pick the packages the event is for, or choose All packages.' });
  }
  if (giftBy === 'ORDER_AMOUNT') {
    if (!e.minAmount || !(Number(e.minAmount) > 0)) errors.push({ field: 'minAmount', message: 'Enter the order amount that gives the gift, like 10000.00.' });
    if (!e.amountBasis) errors.push({ field: 'amountBasis', message: 'Say whether the amount is before tax or with tax.' });
  }
  return errors;
}

/**
 * What can be done: an ended event is kept as it was; End now stops a running one (today is its last day); only an
 * event that has not started can be deleted, since orders may carry a running or ended one's gifts.
 */
export function actionRefusal(code: string, status: GiftEventStatus, action: GiftEventAction): string | null {
  if (action === 'edit') return status === 'ENDED' ? `${code} has ended, so it is kept as it was.` : null;
  if (action === 'end') return status === 'RUNNING' ? null : status === 'SCHEDULED' ? `${code} has not started yet. Change its dates or delete it instead.` : `${code} has already ended.`;
  return status === 'SCHEDULED' ? null : `${code} has ${status === 'RUNNING' ? 'started' : 'ended'}, so orders may carry its gift. End it instead.`;
}

/** "All packages", or the codes. */
export function packagesText(allPackages: boolean, codes: string[]): string {
  return allPackages ? 'All packages' : codes.join(', ') || '—';
}
