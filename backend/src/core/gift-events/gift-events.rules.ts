import type { FieldError } from '../../platform/http/errors';
import { packageStatus, type PackageStatus } from '../packages/packages.rules';

/**
 * Gift events (7 Dec 2026, a client's "EVENT ADDITIONAL"): extra free gifts on top of a package's own gift, for an
 * offer period. Pure functions; the status comes from the dates as a package's does.
 */

export type GiftEventStatus = PackageStatus;
export type GiftEventAction = 'edit' | 'end' | 'delete';

/** Scheduled before its first day, ended after its last day, running in between. */
export function giftEventStatus(e: { runsFrom: string; runsUntil: string | null }, today: string): GiftEventStatus {
  return packageStatus({ ...e, endedOn: null }, today);
}

/** Dates in order, at least one gift, and the packages it is for. */
export function eventErrors(e: { runsFrom: string; runsUntil: string | null; allPackages: boolean; packageCount: number; giftCount: number }): FieldError[] {
  const errors: FieldError[] = [];
  if (e.runsUntil && e.runsUntil < e.runsFrom) errors.push({ field: 'runsUntil', message: 'Runs until cannot be before Runs from.' });
  if (e.giftCount < 1) errors.push({ field: 'gifts', message: 'Add the gift the event gives.' });
  if (!e.allPackages && e.packageCount < 1) errors.push({ field: 'packageCodes', message: 'Pick the packages the event is for, or choose All packages.' });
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
