/**
 * Reference-list rules (CLAUDE.md → Phase 3 · Core business rule 3, last point; decision 1). Item groups, customer
 * categories, areas and credit terms are the short lists that items, customers and suppliers pick from. Records keep
 * the name (or the days, for a credit term), so a name in use never changes and an entry in use is never deleted: it
 * is made inactive, and new records can no longer pick it. Pure functions.
 */
import { lookAlikeNames } from '../dashboard/dashboard.rules';

export const REFERENCE_LISTS = ['item-groups', 'customer-categories', 'areas', 'credit-terms', 'package-categories', 'salesman-groups', 'technician-groups'] as const;
export type ReferenceList = (typeof REFERENCE_LISTS)[number];

export const LIST_WORDS: Record<ReferenceList, { one: string; title: string }> = {
  'item-groups': { one: 'item group', title: 'Item groups' },
  'customer-categories': { one: 'customer category', title: 'Customer categories' },
  areas: { one: 'area', title: 'Areas' },
  'credit-terms': { one: 'credit term', title: 'Credit terms' },
  'package-categories': { one: 'package category', title: 'Package categories' },
  'salesman-groups': { one: 'salesman group', title: 'Salesman groups' },
  'technician-groups': { one: 'technician group', title: 'Technician groups' },
};

/**
 * What a technician group is for (28 Dec 2026, a client): the sales order's option it is picked for. One kind per group;
 * COLLECT is the order's Collect, called Cash and Carry on the client's sales order.
 */
export const TECHNICIAN_GROUP_KINDS = ['INSTALLATION', 'DELIVERY', 'COLLECT'] as const;
export type TechnicianGroupKind = (typeof TECHNICIAN_GROUP_KINDS)[number];
export const TECHNICIAN_GROUP_KIND_LABEL: Record<TechnicianGroupKind, string> = { INSTALLATION: 'Installation', DELIVERY: 'Delivery', COLLECT: 'Cash and Carry' };

/** An area's short code (3 Dec 2026): KL, JH, EM. Document numbers carry it, so it stays short. */
export const AREA_CODE = /^[A-Z0-9]{1,6}$/;

/** Who uses an entry: items for a group; customers for a category or area; customers and suppliers for a credit term; packages for a package category; users for a salesman group. */
export interface ReferenceUse {
  items?: number;
  customers?: number;
  suppliers?: number;
  packages?: number;
  users?: number;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export const usedCount = (u: ReferenceUse) => (u.items ?? 0) + (u.customers ?? 0) + (u.suppliers ?? 0) + (u.packages ?? 0) + (u.users ?? 0);

/** "1 item", "6 customers · 10 suppliers", "Not used" */
export function usedByText(u: ReferenceUse): string {
  const parts = [
    u.items ? plural(u.items, 'item') : null,
    u.customers ? plural(u.customers, 'customer') : null,
    u.suppliers ? plural(u.suppliers, 'supplier') : null,
    u.packages ? plural(u.packages, 'package') : null,
    u.users ? plural(u.users, 'user') : null,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'Not used';
}

/** "Cash" for 0 days, else "30 days": the name a new credit term is offered. */
export const creditTermName = (days: number) => (days === 0 ? 'Cash' : `${days} days`);

/** Records keep the name, so it changes only while nothing uses it. A credit term is kept by its days instead. */
export function renameError(list: ReferenceList, name: string, u: ReferenceUse): string | null {
  // A technician group's name is its code (7 Dec 2026): orders, jobs and Service's people keep it, so it never changes.
  if (list === 'technician-groups') return `“${name}” is the group's code, kept on orders, jobs and people, so it cannot change. Add the new group, then make “${name}” inactive.`;
  if (list === 'credit-terms' || usedCount(u) === 0) return null;
  return `“${name}” is used by ${usedByText(u)}, so its name cannot change. Add the new name, move them to it, then make “${name}” inactive.`;
}

/** Customers and suppliers keep a credit term by its days, so the days change only while nothing uses it. */
export function daysChangeError(name: string, u: ReferenceUse): string | null {
  if (usedCount(u) === 0) return null;
  return `${name} is used by ${usedByText(u)}, so its days cannot change. Add a new credit term instead.`;
}

export function referenceDeleteRefusal(name: string, u: ReferenceUse): string | null {
  if (usedCount(u) === 0) return null;
  return `“${name}” is used by ${usedByText(u)}, so it cannot be deleted. Make it inactive instead.`;
}

/**
 * The C12 banner for item groups that look like one ("Service" and "Services"): moving the smaller group's items to
 * the larger leaves one. Only the first such pair is named.
 */
export function lookAlikeWarning(groups: { name: string; items: string[] }[]): string | null {
  const pair = lookAlikeNames(groups.map((g) => g.name))[0];
  if (!pair) return null;
  const sized = pair.map((name) => groups.find((g) => g.name === name)!).sort((a, b) => b.items.length - a.items.length || a.name.localeCompare(b.name));
  const keep = sized[0]!;
  const move = sized.slice(1).flatMap((g) => g.items);
  const names = pair.map((n) => `“${n}”`).join(' and ');
  if (!move.length) return `${names} look like the same group. One of them is not used and can be deleted.`;
  const shown = move.slice(0, 3).join(', ') + (move.length > 3 ? ' …' : '');
  const others = sized.slice(1).map((g) => `“${g.name}”`).join(' and ');
  return `${names} look like the same group. Moving ${shown} to “${keep.name}” would leave one: change the group on the item, then make ${others} inactive.`;
}

export const REFERENCE_LABELS: Record<string, string> = {
  name: 'Name',
  code: 'Short code',
  description: 'Description',
  kind: 'For',
  sortOrder: 'Order',
  days: 'Days',
  isActive: 'Status',
  defaultType: 'New items: type',
  defaultCanBuy: 'New items: can be bought',
  defaultPurchaseTax: 'New items: purchase tax',
  defaultCanSell: 'New items: can be sold',
  defaultSalesTax: 'New items: sales tax',
  defaultHasTag: 'New items: RFID tag',
};

/** What a new item of an item group starts with (7 Dec 2026); null: no default, the item form's own. */
export interface ItemGroupDefaults {
  defaultType: string | null;
  defaultCanBuy: boolean | null;
  defaultPurchaseTax: string | null;
  defaultCanSell: boolean | null;
  defaultSalesTax: string | null;
  defaultHasTag: boolean | null;
}

export const DEFAULT_FIELDS = ['defaultType', 'defaultCanBuy', 'defaultPurchaseTax', 'defaultCanSell', 'defaultSalesTax', 'defaultHasTag'] as const;

export const DEFAULT_LABELS: Record<(typeof DEFAULT_FIELDS)[number], string> = {
  defaultType: 'New items: type',
  defaultCanBuy: 'New items: can be bought',
  defaultPurchaseTax: 'New items: purchase tax',
  defaultCanSell: 'New items: can be sold',
  defaultSalesTax: 'New items: sales tax',
  defaultHasTag: 'New items: RFID tag',
};

const TYPE_WORDS: Record<string, string> = { STOCK: 'Stock', NON_STOCK: 'Non-stock', SERVICE: 'Service', ASSET: 'Asset' };

/** The defaults as the C12 table shows them: "Stock · sold, SST10 · bought, SST10 · no tag"; "" when none is set. */
export function defaultsText(d: ItemGroupDefaults): string {
  const yes = (v: boolean | null, word: string, tax: string | null) => (v === null ? null : v ? `${word}${tax ? `, ${tax}` : ''}` : `not ${word}`);
  return [
    d.defaultType ? TYPE_WORDS[d.defaultType] ?? d.defaultType : null,
    yes(d.defaultCanSell, 'sold', d.defaultSalesTax),
    yes(d.defaultCanBuy, 'bought', d.defaultPurchaseTax),
    d.defaultHasTag === null ? null : d.defaultHasTag ? 'RFID tag' : 'no tag',
  ]
    .filter(Boolean)
    .join(' · ');
}

/** The audit words of the defaults, in the shape diffRecord compares. */
export function defaultsAudit(d: Partial<ItemGroupDefaults>): Record<string, string | undefined> {
  const word = (v: boolean | null | undefined) => (v === null || v === undefined ? undefined : v ? 'Yes' : 'No');
  return {
    defaultType: d.defaultType ? TYPE_WORDS[d.defaultType] ?? d.defaultType : undefined,
    defaultCanBuy: word(d.defaultCanBuy),
    defaultPurchaseTax: d.defaultPurchaseTax ?? undefined,
    defaultCanSell: word(d.defaultCanSell),
    defaultSalesTax: d.defaultSalesTax ?? undefined,
    defaultHasTag: word(d.defaultHasTag),
  };
}
