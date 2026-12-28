import { Prisma } from '@prisma/client';
import type { FieldError } from '../../platform/http/errors';

/** Package rules (C15, C16; CLAUDE.md → Phase 5). Pure functions, tested in packages.rules.spec.ts. */

/** Like an item code since 3 Dec 2026: any characters, no space at the start or end (CLEAN+@2Y@ALL-IN, SET@2Y@FG); 1 to 40 since 7 Dec 2026, for codes kept from another system. */
export const PACKAGE_CODE = /^\S(?:[^\r\n\t]{0,38}\S)?$/u;

export const GIFT_RULES = ['NONE', 'ALWAYS', 'CHOOSE_ONE'] as const;
export type GiftRule = (typeof GIFT_RULES)[number];
export const GIFT_RULE_LABEL: Record<GiftRule, string> = { NONE: 'No gift', ALWAYS: 'These gifts, always', CHOOSE_ONE: 'Customer chooses 1' };
/** The most gifts a customer may be asked to choose (7 Dec 2026: a client gives 2 of 4). */
export const MAX_GIFT_CHOOSE = 9;

/** "Customer chooses 2": CHOOSE_ONE carries how many different gifts are picked; the stored rule keeps its name. */
export function giftRuleLabel(rule: GiftRule, choose = 1): string {
  return rule === 'CHOOSE_ONE' ? `Customer chooses ${choose}` : GIFT_RULE_LABEL[rule];
}

/** The list's Gift column: "None", "Choose 2 of 4", or the gifts themselves. */
export function giftSummary(rule: GiftRule, choose: number, gifts: PackageLine[]): string {
  if (rule === 'NONE') return 'None';
  if (rule === 'CHOOSE_ONE') return `Choose ${choose} of ${gifts.length}`;
  return linesText(gifts);
}

export type PackageStatus = 'SCHEDULED' | 'RUNNING' | 'ENDED';
export const PACKAGE_STATUSES: readonly PackageStatus[] = ['RUNNING', 'SCHEDULED', 'ENDED'];
export const STATUS_LABEL: Record<PackageStatus, string> = { SCHEDULED: 'Scheduled', RUNNING: 'Running', ENDED: 'Ended' };

export type PackageAction = 'edit' | 'end' | 'delete' | 'duplicate';

/** Scheduled before its first day, ended after its last day (or once ended early), running in between. */
export function packageStatus(p: { runsFrom: string; runsUntil: string | null; endedOn: string | null }, today: string): PackageStatus {
  if (p.endedOn && p.endedOn < today) return 'ENDED';
  if (p.runsUntil && p.runsUntil < today) return 'ENDED';
  if (p.runsFrom > today) return 'SCHEDULED';
  return 'RUNNING';
}

/** End now only stops a package that is running: it runs through today and is ended from tomorrow. */
export function endRefusal(code: string, status: PackageStatus, endedOn: string | null = null): string | null {
  if (status === 'RUNNING') return endedOn ? `${code} was ended already. Today is its last day.` : null;
  return status === 'SCHEDULED' ? `${code} has not started yet. Change its dates or delete it instead.` : `${code} has already ended.`;
}

export interface PackageLine {
  itemCode: string;
  qty: Prisma.Decimal;
  uomCode: string;
  /** Items only (30 Nov 2026): the warranty in months when sold in this package; null: the item's own. */
  warrantyMonths?: number | null;
}

/** What the form knows about an item that can go into a package or be given away. */
export interface LineItem {
  name: string;
  status: string;
  isSellable: boolean;
  units: string[];
}

/** The package's own fields: a name, dates in order, a price above 0, and a gift rule that matches its gifts. */
export function headerErrors(p: { runsFrom: string; runsUntil: string | null; packagePrice: Prisma.Decimal; giftRule: GiftRule; giftCount: number; giftChoose?: number }): FieldError[] {
  const errors: FieldError[] = [];
  if (p.runsUntil && p.runsUntil < p.runsFrom) errors.push({ field: 'runsUntil', message: 'Runs until cannot be before Runs from.' });
  if (p.packagePrice.lte(0)) errors.push({ field: 'packagePrice', message: 'The package price must be more than 0.' });
  if (p.giftRule === 'NONE' && p.giftCount > 0) errors.push({ field: 'gifts', message: 'Remove the gifts, or choose how they are given.' });
  if (p.giftRule === 'ALWAYS' && p.giftCount < 1) errors.push({ field: 'gifts', message: 'Add the gift, or choose No gift.' });
  const choose = p.giftChoose ?? 1;
  if (p.giftRule === 'CHOOSE_ONE' && (!Number.isInteger(choose) || choose < 1 || choose > MAX_GIFT_CHOOSE)) {
    errors.push({ field: 'giftChoose', message: `The customer chooses 1 to ${MAX_GIFT_CHOOSE} gifts.` });
  } else if (p.giftRule === 'CHOOSE_ONE' && p.giftCount <= choose) {
    // Choosing as many as there are is no choice: that is "These gifts, always".
    errors.push({ field: 'gifts', message: `Add at least ${choose + 1} gifts for the customer to choose ${choose} from.` });
  }
  return errors;
}

/**
 * Items and gifts: at least one item; each line an active item in one of its units, with a quantity above 0, and no
 * item twice in the same list. Package items must be for sale; a gift only has to be active, since a gift item is
 * often not sold on its own.
 */
export function lineErrors(list: 'items' | 'gifts', lines: PackageLine[], items: Map<string, LineItem>): FieldError[] {
  const errors: FieldError[] = [];
  if (list === 'items' && lines.length === 0) errors.push({ field: 'items', message: 'Add at least one item to the package.' });
  const seen = new Set<string>();
  lines.forEach((l, i) => {
    const at = `${list}[${i}]`;
    const item = items.get(l.itemCode);
    if (!item) errors.push({ field: `${at}.itemCode`, message: `${l.itemCode} is not an item in Core.` });
    else if (item.status !== 'ACTIVE') errors.push({ field: `${at}.itemCode`, message: `${l.itemCode} is ${item.status.toLowerCase()}, so it cannot be used.` });
    else if (list === 'items' && !item.isSellable) errors.push({ field: `${at}.itemCode`, message: `${l.itemCode} is not for sale.` });
    else if (!item.units.includes(l.uomCode)) errors.push({ field: `${at}.uomCode`, message: `${l.itemCode} is not kept in ${l.uomCode}. Use ${item.units.join(' or ')}.` });
    if (seen.has(l.itemCode)) errors.push({ field: `${at}.itemCode`, message: `${l.itemCode} is in the list twice. Change the quantity instead.` });
    seen.add(l.itemCode);
    if (l.qty.lte(0)) errors.push({ field: `${at}.qty`, message: 'The quantity must be more than 0.' });
  });
  return errors;
}

export { spreadPrice, type SpreadLine, type SpreadResult } from '../../master-data/package-price.rules';
import type { SpreadResult } from '../../master-data/package-price.rules';

/** A package price above the items' normal value is allowed, but the form says so. */
export function priceWarning(spread: SpreadResult): string | null {
  if (spread.missing.length) return `No list price today for ${spread.missing.join(', ')} on this price list, so the saving cannot be worked out.`;
  if (spread.saves.lt(0)) return `The package costs ${spread.saves.neg().toFixed(2)} more than its items on their own.`;
  return null;
}

/** Lines as text for the audit trail and the event: "1 × TB-DIN-06 PCS, 6 × CH-DIN-01 PCS". */
export function linesText(lines: PackageLine[]): string {
  return lines.map((l) => `${l.qty.toString()} × ${l.itemCode} ${l.uomCode}${l.warrantyMonths ? ` (${l.warrantyMonths} months warranty)` : ''}`).join(', ') || '—';
}

/**
 * After a duplicate (28 Dec 2026): a gift event is offered the copy when it lists the package copied from by code, does
 * not list the copy yet and has not ended. An event for all packages already takes the copy.
 */
export function offersCopy(e: { allPackages: boolean; status: PackageStatus; packageCodes: string[] }, from: string, to: string): boolean {
  return !e.allPackages && e.status !== 'ENDED' && e.packageCodes.includes(from) && !e.packageCodes.includes(to);
}

/**
 * The code a copy starts with: the old code with -2, or -3 and on when that is taken (PK-DIN-06 → PK-DIN-06-2). The
 * whole code is kept, since codes may end in their own numbers. Empty when none fits in 40 characters.
 */
export function copyCode(code: string, taken: (c: string) => boolean): string {
  for (let n = 2; n < 1000; n++) {
    const next = `${code}-${n}`;
    if (next.length > 40) return '';
    if (!taken(next)) return next;
  }
  return '';
}
