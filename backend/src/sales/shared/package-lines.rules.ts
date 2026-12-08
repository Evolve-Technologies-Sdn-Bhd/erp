import { Prisma } from '@prisma/client';
import type { MdGiftEvent, MdPackage } from '../../master-data/master-data.port';
import { packageRunsOn, spreadPrice } from '../../master-data/package-price.rules';
import type { FieldError } from '../../platform/http/errors';

/**
 * Package lines on a sales order (phase 5, F1 part 3). A package goes on the order as one line, and is kept as its
 * items priced from the package (FIELD_SALES_SEED_DATA.md choice 4) plus its free gifts at 0.00 (choice 3), so
 * delivery, invoice, returns and stock work on real items. Pure functions, tested in package-lines.rules.spec.ts.
 */

export type LineKind = 'ITEM' | 'PACKAGE' | 'GIFT';

/** What a package line on the order asks for: the package, how many sets, and the gifts the customer chose. */
export interface PackageRequest {
  index: number;
  packageCode: string;
  qty: string;
  /** One gift, as the phone app and earlier screens send it. */
  giftItemCode?: string | null;
  /** The gifts chosen (7 Dec 2026); wins over giftItemCode when sent. */
  giftItemCodes?: string[] | null;
  /** Gift events whose gift the customer does not take, each with why (7 Dec 2026). */
  declinedEvents?: { code: string; reason?: string | null }[] | null;
}

/** An event gift the customer did not take, kept on the order with why. */
export interface DeclinedEvent {
  code: string;
  name: string;
  reason: string;
}

/** The events that give their gift with this package: every package, or the ones listed. */
export function eventsFor(packageCode: string, events: MdGiftEvent[]): MdGiftEvent[] {
  // Events given on the order amount (8 Dec 2026) are not given with a package set.
  return events.filter((e) => e.giftBy !== 'ORDER_AMOUNT' && (e.allPackages || e.packageCodes.includes(packageCode)));
}

/** The gifts asked for, from either field, trimmed and in capitals. */
export function chosenGifts(req: Pick<PackageRequest, 'giftItemCode' | 'giftItemCodes'>): string[] {
  const list = req.giftItemCodes ?? (req.giftItemCode ? [req.giftItemCode] : []);
  return list.map((c) => c.trim().toUpperCase()).filter(Boolean);
}

/** The package fields every line of one package carries. */
export interface PackageMeta {
  lineKind: LineKind;
  packageGroup: number | null;
  packageCode: string | null;
  packageName: string | null;
  packageQty: Prisma.Decimal | null;
  packagePrice: Prisma.Decimal | null;
  packageUomCode: string | null;
  /** The package's terms (what it includes, its warranty) as they were when the order was saved, for the printout. */
  packageTerms: string | null;
  /** A GIFT line a gift event gave (7 Dec 2026), not one chosen from the package. */
  giftEventCode: string | null;
  giftEventName: string | null;
  /** On the package's item lines: JSON of the event gifts declined, with why. */
  declinedEvents: string | null;
}

export const ITEM_META: PackageMeta = {
  lineKind: 'ITEM', packageGroup: null, packageCode: null, packageName: null, packageQty: null, packagePrice: null, packageUomCode: null, packageTerms: null,
  giftEventCode: null, giftEventName: null, declinedEvents: null,
};

/** One line of the order the package becomes. */
export interface ExpandedLine {
  itemCode: string;
  qty: string;
  unitPrice: string;
  /** Sold under the package's tax code; the list price kept is the package's price for the item, so no price check trips. */
  taxCode: string;
  listPrice: string | null;
  meta: PackageMeta;
}

const D = (v: string | number) => new Prisma.Decimal(v);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "1 Dec 2026" */
export const dayText = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
const plainQty = (v: Prisma.Decimal) => (v.isInteger() ? v.toFixed(0) : v.toString());

/** Why the package cannot be sold on that date, or null. */
export function notRunningReason(p: Pick<MdPackage, 'code' | 'runsFrom' | 'runsUntil' | 'endedOn'>, date: string): string | null {
  if (packageRunsOn(p, date)) return null;
  if (p.runsFrom > date) return `${p.code} starts on ${dayText(p.runsFrom)}, so it cannot be sold yet.`;
  const last = p.endedOn && (!p.runsUntil || p.endedOn < p.runsUntil) ? p.endedOn : p.runsUntil!;
  return `${p.code} ended on ${dayText(last)}, so it cannot be sold.`;
}

/**
 * Turns one package request into its order lines. `prices` holds the list prices on the package's price list on the
 * order date (key `item|unit`); `salesUnits` the unit Sales sells each item in. The spread is worked out once per
 * set, and the items' quantities are the package's quantities × sets.
 */
export function expandPackage(
  req: PackageRequest,
  pkg: MdPackage | null,
  ctx: { docDate: string; group: number; prices: Map<string, string>; salesUnits: Map<string, string>; events?: MdGiftEvent[] },
): { lines: ExpandedLine[]; errors: FieldError[] } {
  const at = `lines[${req.index}]`;
  const errors: FieldError[] = [];
  if (!pkg) return { lines: [], errors: [{ field: `${at}.packageCode`, message: 'Pick a package from Core.' }] };
  const notRunning = notRunningReason(pkg, ctx.docDate);
  if (notRunning) errors.push({ field: `${at}.packageCode`, message: notRunning });
  const sets = /^\d+(\.\d+)?$/.test(req.qty) ? D(req.qty) : D(0);
  if (!sets.isInteger() || sets.lte(0)) errors.push({ field: `${at}.qty`, message: 'Packages are sold in whole sets.' });

  for (const l of [...pkg.items, ...pkg.gifts]) {
    const unit = ctx.salesUnits.get(l.itemCode);
    if (unit && unit !== l.uomCode) {
      errors.push({ field: `${at}.packageCode`, message: `${pkg.code} has ${l.itemCode} in ${l.uomCode}, but Sales sells ${l.itemCode} in ${unit}. Change the package in Core.` });
    }
  }

  const spread = spreadPrice(D(pkg.packagePrice), pkg.items.map((i) => {
    const price = ctx.prices.get(`${i.itemCode}|${i.uomCode}`);
    return { itemCode: i.itemCode, qty: D(i.qty), uomCode: i.uomCode, listPrice: price ? D(price) : null };
  }));
  if (spread.missing.length) {
    errors.push({ field: `${at}.packageCode`, message: `${pkg.code}: ${pkg.priceListCode} has no price for ${spread.missing.join(', ')}, so the package price cannot be spread over its items. Add the price in Core.` });
  }

  const chosen = chosenGifts(req);
  let gifts = pkg.gifts;
  if (pkg.giftRule === 'NONE') {
    if (chosen.length) errors.push({ field: `${at}.giftItemCode`, message: `${pkg.code} has no free gift.` });
    gifts = [];
  } else if (pkg.giftRule === 'CHOOSE_ONE') {
    errors.push(...giftChoiceErrors(at, pkg, chosen));
    gifts = pkg.gifts.filter((g) => chosen.includes(g.itemCode));
  }
  // Gift events running on the order date give their gifts too, unless the customer does not take one (with why).
  const running = eventsFor(pkg.code, ctx.events ?? []);
  const declined: DeclinedEvent[] = [];
  for (const d of req.declinedEvents ?? []) {
    const event = running.find((e) => e.code === d.code.trim().toUpperCase());
    if (!event || declined.some((x) => x.code === event.code)) continue;
    const reason = (d.reason ?? '').trim();
    if (!reason) errors.push({ field: `${at}.declinedEvents`, message: `Say why the customer does not take the ${event.name} gift.` });
    else declined.push({ code: event.code, name: event.name, reason: reason.slice(0, 200) });
  }
  if (errors.length) return { lines: [], errors };

  const meta = (lineKind: LineKind, event: MdGiftEvent | null = null): PackageMeta => ({
    lineKind, packageGroup: ctx.group, packageCode: pkg.code, packageName: pkg.name, packageQty: sets, packagePrice: D(pkg.packagePrice), packageUomCode: pkg.uomCode,
    packageTerms: pkg.terms?.trim() || null,
    giftEventCode: event?.code ?? null,
    giftEventName: event?.name ?? null,
    declinedEvents: lineKind === 'PACKAGE' && declined.length ? JSON.stringify(declined) : null,
  });
  const items: ExpandedLine[] = pkg.items.map((i, n) => {
    const unitPrice = spread.lines[n]!.unitPrice.toFixed(4);
    return { itemCode: i.itemCode, qty: plainQty(D(i.qty).mul(sets)), unitPrice, taxCode: pkg.salesTaxCode, listPrice: unitPrice, meta: meta('PACKAGE') };
  });
  const free: ExpandedLine[] = gifts.map((g) => ({ itemCode: g.itemCode, qty: plainQty(D(g.qty).mul(sets)), unitPrice: '0', taxCode: pkg.salesTaxCode, listPrice: null, meta: meta('GIFT') }));
  const fromEvents: ExpandedLine[] = running
    .filter((e) => !declined.some((d) => d.code === e.code))
    .flatMap((e) => e.gifts.map((g) => ({ itemCode: g.itemCode, qty: plainQty(D(g.qty).mul(sets)), unitPrice: '0', taxCode: pkg.salesTaxCode, listPrice: null, meta: meta('GIFT', e) })));
  return { lines: [...items, ...free, ...fromEvents], errors: [] };
}

/**
 * "Customer chooses n" (7 Dec 2026): exactly n of the package's gifts, all different. The same gift twice is refused,
 * as the client asked: 2 of 4 means two different gifts.
 */
export function giftChoiceErrors(at: string, pkg: Pick<MdPackage, 'code' | 'gifts' | 'giftChoose'>, chosen: string[]): FieldError[] {
  const n = pkg.giftChoose || 1;
  const field = `${at}.giftItemCode`;
  const unknown = chosen.filter((c) => !pkg.gifts.some((g) => g.itemCode === c));
  if (unknown.length) return [{ field, message: `${unknown.join(', ')} ${unknown.length === 1 ? 'is' : 'are'} not one of the gifts of ${pkg.code}.` }];
  if (new Set(chosen).size !== chosen.length) return [{ field, message: `Pick ${n} different gifts for ${pkg.code}; the same gift cannot be chosen twice.` }];
  if (chosen.length !== n) {
    if (!chosen.length) return [{ field, message: n === 1 ? `Pick the free gift for ${pkg.code}.` : `Pick ${n} free gifts for ${pkg.code}.` }];
    return [{ field, message: `Pick ${n} free gift${n === 1 ? '' : 's'} for ${pkg.code}, not ${chosen.length}.` }];
  }
  return [];
}

/** Field errors of the built lines point at the line the user typed, not at the item lines a package became. */
export function toEnteredLine(errors: FieldError[], origin: number[]): FieldError[] {
  return errors.map((e) => {
    const m = /^lines\[(\d+)\](.*)$/.exec(e.field);
    if (!m) return e;
    const at = origin[Number(m[1])];
    return at === undefined ? e : { ...e, field: `lines[${at}]${m[2]}` };
  });
}
