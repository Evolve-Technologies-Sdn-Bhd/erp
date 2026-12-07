import { Injectable } from '@nestjs/common';
import type { MdmPackage, MdmPackageGift, MdmPackageItem } from '@prisma/client';
import { ClockService } from '../../../platform/clock/clock.service';
import type { RequestContext } from '../../../platform/context/request-context';
import { PrismaService } from '../../../platform/prisma/prisma.service';
import { CORE_PERMISSIONS as P } from '../../core.permissions';
import { CreatePackageDto, UpdatePackageDto } from '../../packages/dto/package.dto';
import { GIFT_RULES, packageStatus, type GiftRule } from '../../packages/packages.rules';
import { PackagesQuery } from '../../packages/packages.query';
import { PackagesService } from '../../packages/packages.service';
import { parseAmount, parseDate, updateText } from '../imports.rules';
import { problemOf, resultText, validateDto, type ImportOptions, type Importer, type PlannedRow } from './importer';

type Line = { itemCode: string; qty: string; uomCode: string; warrantyMonths?: string | null };

/** "Choose 2", "Customer chooses 2", "Pick two" … → how many gifts the customer chooses, or null when it is not that. */
function chooseCountOf(value: string): number | null {
  const v = value.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  const m = v.match(/^(?:customer)?(?:chooses?|picks?)(one|two|three|\d+)$/);
  if (!m) return null;
  return ({ one: 1, two: 2, three: 3 } as Record<string, number>)[m[1]!] ?? Number(m[1]);
}

/** "Choose one", "choose 2", "Customer chooses 1", "CHOOSE_ONE", "NIL" … → the gift rule; null when blank, undefined when unknown. */
function giftRuleOf(value: string): GiftRule | null | undefined {
  const v = value.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!v) return null;
  if (['none', 'nogift', 'no', 'nil'].includes(v)) return 'NONE';
  if (['always', 'thesegiftsalways', 'all', 'yes'].includes(v)) return 'ALWAYS';
  if (chooseCountOf(value) !== null) return 'CHOOSE_ONE';
  return GIFT_RULES.find((r) => r.toLowerCase().replace(/_/g, '') === v);
}

/** "Item" or "Gift", as the template writes them; blank is an item. */
function lineKindOf(value: string): 'ITEM' | 'GIFT' | undefined {
  const v = value.trim().toLowerCase();
  if (!v || v === 'item' || v === 'items') return 'ITEM';
  if (v === 'gift' || v === 'gifts' || v === 'free gift') return 'GIFT';
  return undefined;
}

/**
 * A package's items written in one cell, one per line, as a client's own sheet keeps them (7 Dec 2026):
 * "1. WD-OS-UV-WH | 1 UNIT", "2. PRO-SAND | 10 KG", "3. FILTER | 1" (the item's unit), "4. TERMS | UNIT" (one).
 */
export function itemsCellLines(cell: string): { lines: Line[]; errors: string[] } {
  const lines: Line[] = [];
  const errors: string[] = [];
  for (const raw of cell.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)) {
    const m = raw.match(/^(?:\d+\s*[.)]+\s*)?([^|]+?)\s*(?:\|\s*(.*))?$/);
    const amount = (m?.[2] ?? '').trim().match(/^([\d.,]+)?\s*([A-Za-z]+)?$/);
    if (!m || !amount) {
      errors.push(`Items: "${raw}" is not "item code | quantity unit".`);
      continue;
    }
    lines.push({ itemCode: m[1]!.trim().toUpperCase(), qty: parseAmount(amount[1] ?? '1'), uomCode: (amount[2] ?? '').toUpperCase() });
  }
  return { lines, errors };
}

/**
 * The Gift rule cell as a client's own sheet writes it (7 Dec 2026): "NIL", or "CHOOSE 1" / "CHOOSE 2" with the gifts
 * numbered under it ("1.) AC-SHOWER-HEAD"); the customer picks that many different gifts. A second list ("EVENT
 * ADDITIONAL") is refused with why, rather than saved as something it is not: event gifts are set up on their own.
 */
export function giftCell(cell: string): { rule: GiftRule | null | undefined; choose: number | null; gifts: Line[] | null; errors: string[] } {
  const rows = cell.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  if (rows.length <= 1 && !/^choose\s*\d/i.test(rows[0] ?? '')) return { rule: giftRuleOf(rows[0] ?? ''), choose: chooseCountOf(rows[0] ?? ''), gifts: null, errors: [] };
  const errors: string[] = [];
  const gifts: Line[] = [];
  let rule: GiftRule | null | undefined = null;
  let choose: number | null = null;
  let heading: string | null = null;
  for (const row of rows) {
    const chooseRow = row.match(/^choose\s*(\d+)$/i);
    const gift = row.match(/^\d+\s*[.)]+\s*(\S+)/);
    if (chooseRow && !gifts.length && !heading) {
      rule = 'CHOOSE_ONE';
      choose = Number(chooseRow[1]);
    } else if (gift && !heading) gifts.push({ itemCode: gift[1]!.toUpperCase(), qty: '1', uomCode: '' });
    else if (gift && heading) {
      errors.push(`Gift rule: the gifts under "${heading}" are not package gifts. Leave them out here; extra gifts for an offer period are set up on their own.`);
      break;
    } else if (!gift) heading = row;
  }
  if (rule === null) rule = gifts.length === 0 ? 'NONE' : gifts.length === 1 ? 'ALWAYS' : 'CHOOSE_ONE';
  return { rule, choose, gifts, errors };
}

const once = <T>(f: () => Promise<T>) => {
  let started: Promise<T> | null = null;
  return () => (started ??= f());
};

/**
 * Packages from CSV (C14, 5 Dec 2026): rows with the same package code make one package, whose own details (name,
 * price, dates …) come from its first row with a value. Its items come one per row (Line, Item, Qty, Unit, Warranty)
 * or, since 7 Dec 2026, all in one Items cell, as a client's sheet keeps them; its gifts as Gift rows or listed in the
 * Gift rule cell. A known code is updated and the file's lines replace its items and gifts, as saving the package
 * form does; an item line with no warranty keeps the months the package gave that item. A file with no item columns
 * changes the packages' details only and never their items (the safeguard, 7 Dec 2026); it cannot add a package.
 * Each package is checked by the package form's own rules and saved on its own; every row of a package shows the
 * package's outcome, and a problem sends all its rows back, so the fixed file comes back whole.
 */
@Injectable()
export class PackageImporter implements Importer {
  readonly permission = P.PRICE_LIST_EDIT;

  constructor(
    private readonly prisma: PrismaService,
    private readonly packages: PackagesService,
    private readonly query: PackagesQuery,
    private readonly clock: ClockService,
  ) {}

  async plan(ctx: RequestContext, rows: Record<string, string>[], options?: ImportOptions): Promise<PlannedRow[]> {
    const tenantId = ctx.tenantId;
    const columns = options?.columns;
    const hasLines = !columns || columns.has('item') || columns.has('items');
    const codeOf = (r: Record<string, string>) => (r.code ?? '').trim().toUpperCase();
    const groups = new Map<string, number[]>();
    rows.forEach((r, i) => {
      const code = codeOf(r);
      if (code) groups.set(code, [...(groups.get(code) ?? []), i]);
    });
    const codes = [...groups.keys()];
    const [existing, current, categories, priceLists] = await Promise.all([
      this.prisma.mdmPackage.findMany({ where: { tenantId, code: { in: codes } } }),
      this.query.lines(tenantId, codes),
      this.prisma.mdmPackageCategory.findMany({ where: { tenantId }, select: { name: true } }),
      this.prisma.mdmPriceList.findMany({ where: { tenantId }, select: { code: true } }),
    ]);
    const known = new Map(existing.map((p) => [p.code, p]));
    const categoryOf = (v: string) => categories.find((c) => c.name.toLowerCase() === v.toLowerCase())?.name ?? v;

    const planned: PlannedRow[] = rows.map((r) => ({
      status: 'problem',
      code: null,
      display: { code: codeOf(r) || '—', line: '', price: '' },
      result: 'Give the package code on every row.',
    }));

    for (const [code, indexes] of groups) {
      const groupRows = indexes.map((i) => rows[i]!);
      const first = (key: string) => groupRows.map((r) => (r[key] ?? '').trim()).find((v) => v) ?? '';
      const before = known.get(code) ?? null;
      const errors: string[] = [];

      // The package's own details: the file's value, else the package as it is, else a default for a new one.
      const plain: Record<string, unknown> = before ? this.requestOf(before) : { code, runsFrom: this.clock.today() };
      const set = (key: string, field: string, f: (s: string) => unknown = (s) => s) => {
        const v = first(key);
        if (v) plain[field] = f(v);
      };
      set('name', 'name');
      set('packageUnit', 'uomCode', (s) => s.toUpperCase());
      set('salesTax', 'salesTaxCode', (s) => s.toUpperCase());
      set('price', 'packagePrice', parseAmount);
      set('category', 'category', categoryOf);
      set('description', 'terms');
      const list = first('priceList').toUpperCase();
      if (list && !priceLists.some((l) => l.code === list) && /^[\d.,\s]+$/.test(list)) {
        errors.push(`Price list ${list} looks like a price. Give the code of the price list the items are priced from (${priceLists.map((l) => l.code).slice(0, 3).join(', ')}).`);
      } else if (list) plain.priceListCode = list;
      for (const [key, field, label] of [['from', 'runsFrom', 'Runs from'], ['until', 'runsUntil', 'Runs until']] as const) {
        const v = first(key);
        if (!v) continue;
        const date = parseDate(v);
        if (date) plain[field] = date;
        else errors.push(`${label} ${v} is not a date: write it day first (1/12/2026) or as 2026-12-01.`);
      }

      // The lines: the file's items replace the package's; a file without item columns keeps them.
      const items: Line[] = [];
      const gifts: Line[] = [];
      groupRows.forEach((r, n) => {
        const v = (key: string) => (r[key] ?? '').trim();
        if (v('items')) {
          const cell = itemsCellLines(v('items'));
          items.push(...cell.lines);
          errors.push(...cell.errors);
        }
        if (!v('item') && !v('line')) return;
        const kind = lineKindOf(v('line'));
        if (!kind) return void errors.push(`Row ${indexes[n]! + 1}: Line is Item or Gift, not ${v('line')}.`);
        if (!v('item')) return void errors.push(`Row ${indexes[n]! + 1}: give the item code.`);
        const line: Line = { itemCode: v('item').toUpperCase(), qty: parseAmount(v('qty') || '1'), uomCode: v('unit').toUpperCase() };
        if (kind === 'ITEM') {
          line.warrantyMonths = v('warranty') || null;
          items.push(line);
        } else gifts.push(line);
      });
      const gift = giftCell(first('giftRule'));
      errors.push(...gift.errors);
      if (gift.gifts) gifts.push(...gift.gifts);

      const mine = <T extends { packageCode: string }>(list: T[]) => list.filter((l) => l.packageCode === code);
      const keepItems = !hasLines;
      const keepGifts = !hasLines && !gift.gifts;
      if (keepItems && !before) errors.push('A new package needs its items: add the Items column, or the Line, Item and Qty columns.');
      const finalItems: Line[] = keepItems ? mine(current.items).map(this.lineOf) : items;
      const finalGifts: Line[] = keepGifts ? mine(current.gifts).map(this.lineOf) : gifts;
      // An item line with no warranty keeps the months this package already gave that item.
      if (!keepItems && before) {
        for (const l of finalItems) {
          if (l.warrantyMonths) continue;
          const had = mine(current.items).find((i) => i.itemCode === l.itemCode && i.warrantyMonths);
          l.warrantyMonths = had ? String(had.warrantyMonths) : null;
        }
      }
      // A line without a unit takes the item's base unit; a package written as an item is said so.
      const lineCodes = [...new Set([...finalItems, ...finalGifts].map((l) => l.itemCode))];
      const [bases, nested] = await Promise.all([
        this.prisma.mdmItem.findMany({ where: { tenantId, code: { in: lineCodes } }, select: { code: true, baseUom: true } }),
        this.prisma.mdmPackage.findMany({ where: { tenantId, code: { in: lineCodes } }, select: { code: true } }),
      ]);
      const inFile = new Set(codes);
      for (const c of lineCodes) {
        if (bases.some((b) => b.code === c)) continue;
        if (nested.some((p) => p.code === c) || inFile.has(c)) errors.push(`${c} is a package, not an item. A package lists items only: write that package's items here instead.`);
      }
      for (const l of [...finalItems, ...finalGifts]) if (!l.uomCode) l.uomCode = bases.find((b) => b.code === l.itemCode)?.baseUom ?? '';
      plain.items = finalItems;
      plain.gifts = finalGifts;

      const rule = gift.gifts ? gift.rule : giftRuleOf(first('giftRule'));
      if (rule === undefined) errors.push(`Gift rule ${first('giftRule')} is not one of None, Always, Choose 1 or Choose 2.`);
      else plain.giftRule = rule ?? (before && keepGifts ? before.giftRule : finalGifts.length === 0 ? 'NONE' : finalGifts.length === 1 ? 'ALWAYS' : 'CHOOSE_ONE');
      // How many the customer chooses: the file's "Choose 2", else the package's own, else 1.
      if (gift.choose !== null) plain.giftChoose = gift.choose;

      const lineText = (r: Record<string, string>) => {
        if ((r.items ?? '').trim()) {
          const n = itemsCellLines(r.items!).lines.length;
          return `${n} item${n === 1 ? '' : 's'}${gift.gifts?.length ? ` · ${gift.gifts.length} gift${gift.gifts.length === 1 ? '' : 's'}` : ''}`;
        }
        if (keepItems) return 'Items kept';
        const kind = lineKindOf(r.line ?? '') === 'GIFT' ? 'Gift' : 'Item';
        return r.item?.trim() ? `${kind} · ${r.item.trim().toUpperCase()} × ${parseAmount(r.qty?.trim() || '1')}` : '—';
      };
      const display = (r: Record<string, string>) => ({
        code: before ? code : `New · ${code}`,
        name: String(plain.name ?? ''),
        line: lineText(r),
        price: String(plain.packagePrice ?? ''),
      });
      const fill = (row: Omit<PlannedRow, 'display' | 'code'>) => {
        for (const i of indexes) planned[i] = { ...row, code, display: display(rows[i]!) };
      };

      if (!errors.length && before && packageStatus(this.query.dates(before), this.clock.today()) === 'ENDED') {
        errors.push(`${code} has ended, so it is kept as it was. Import it under a new code.`);
      }
      if (errors.length) {
        fill({ status: 'problem', result: resultText(errors[0]!) });
        continue;
      }
      const checked = before ? await validateDto(UpdatePackageDto, { ...plain, version: before.version }) : await validateDto(CreatePackageDto, plain);
      if (checked.errors.length) {
        fill({ status: 'problem', result: resultText(checked.errors[0]!) });
        continue;
      }
      let preview: Awaited<ReturnType<PackagesService['preview']>>;
      try {
        preview = await this.packages.preview(ctx, checked.dto, before);
      } catch (error) {
        fill({ status: 'problem', result: problemOf(error) });
        continue;
      }
      if (preview.errors.length) {
        fill({ status: 'problem', result: resultText(preview.errors[0]!.message) });
        continue;
      }
      if (before && !preview.changes.length) {
        fill({ status: 'unchanged', result: 'No change' });
        continue;
      }
      const save = once(async () =>
        before ? (await this.packages.update(ctx, before.id, checked.dto as UpdatePackageDto)).code : (await this.packages.create(ctx, checked.dto as CreatePackageDto)).code,
      );
      const count = `${finalItems.length} item${finalItems.length === 1 ? '' : 's'}${finalGifts.length ? `, ${finalGifts.length} gift${finalGifts.length === 1 ? '' : 's'}` : ''}`;
      const kept = keepItems ? ' (items kept)' : '';
      fill({ status: before ? 'update' : 'new', result: before ? `${updateText(preview.changes)}${kept}` : `New package (${count})`, apply: save });
    }
    return planned;
  }

  /** A stored line as the form's request sends it. */
  private lineOf(l: MdmPackageItem | MdmPackageGift): Line {
    return {
      itemCode: l.itemCode,
      qty: l.qty.toString(),
      uomCode: l.uomCode,
      warrantyMonths: 'warrantyMonths' in l && l.warrantyMonths ? String(l.warrantyMonths) : null,
    };
  }

  /** A stored package as the form's request would send it; its lines come separately. */
  private requestOf(p: MdmPackage): Record<string, unknown> {
    const dates = this.query.dates(p);
    return {
      name: p.name, uomCode: p.uomCode, salesTaxCode: p.salesTaxCode, priceListCode: p.priceListCode, packagePrice: p.packagePrice.toFixed(2),
      giftRule: p.giftRule, giftChoose: p.giftChoose, runsFrom: dates.runsFrom, runsUntil: dates.runsUntil,
    };
  }
}
