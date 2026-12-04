import { Injectable } from '@nestjs/common';
import type { MdmPackage } from '@prisma/client';
import { ClockService } from '../../../platform/clock/clock.service';
import type { RequestContext } from '../../../platform/context/request-context';
import { PrismaService } from '../../../platform/prisma/prisma.service';
import { CORE_PERMISSIONS as P } from '../../core.permissions';
import { CreatePackageDto, UpdatePackageDto } from '../../packages/dto/package.dto';
import { GIFT_RULES, packageStatus, type GiftRule } from '../../packages/packages.rules';
import { PackagesQuery } from '../../packages/packages.query';
import { PackagesService } from '../../packages/packages.service';
import { parseAmount, parseDate, updateText } from '../imports.rules';
import { problemOf, resultText, validateDto, type Importer, type PlannedRow } from './importer';

/** "Choose one", "choose 1", "Customer chooses 1", "CHOOSE_ONE" … → the gift rule; null when blank, undefined when unknown. */
function giftRuleOf(value: string): GiftRule | null | undefined {
  const v = value.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!v) return null;
  if (['none', 'nogift', 'no'].includes(v)) return 'NONE';
  if (['always', 'thesegiftsalways', 'all', 'yes'].includes(v)) return 'ALWAYS';
  if (['chooseone', 'choose1', 'customerchooses1', 'customerchoosesone', 'pickone'].includes(v)) return 'CHOOSE_ONE';
  return GIFT_RULES.find((r) => r.toLowerCase().replace(/_/g, '') === v);
}

/** "Item" or "Gift", as the template writes them; blank is an item. */
function lineKindOf(value: string): 'ITEM' | 'GIFT' | undefined {
  const v = value.trim().toLowerCase();
  if (!v || v === 'item' || v === 'items') return 'ITEM';
  if (v === 'gift' || v === 'gifts' || v === 'free gift') return 'GIFT';
  return undefined;
}

const once = <T>(f: () => Promise<T>) => {
  let started: Promise<T> | null = null;
  return () => (started ??= f());
};

/**
 * Packages from CSV (C14, 5 Dec 2026): one row per item or gift of a package; rows with the same package code make one
 * package, whose own details (name, price, dates …) come from its first row with a value. A known code updates the
 * package and the file's lines replace its items and gifts, as saving the package form does (the user's choice); a new
 * code adds a package. Each package is checked by the package form's own rules and saved on its own; every row of a
 * package shows the package's outcome, and a problem sends all its rows back, so the fixed file comes back whole.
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

  async plan(ctx: RequestContext, rows: Record<string, string>[]): Promise<PlannedRow[]> {
    const tenantId = ctx.tenantId;
    const codeOf = (r: Record<string, string>) => (r.code ?? '').trim().toUpperCase();
    const groups = new Map<string, number[]>();
    rows.forEach((r, i) => {
      const code = codeOf(r);
      if (code) groups.set(code, [...(groups.get(code) ?? []), i]);
    });
    const codes = [...groups.keys()];
    const existing = await this.prisma.mdmPackage.findMany({ where: { tenantId, code: { in: codes } } });
    const known = new Map(existing.map((p) => [p.code, p]));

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
      set('priceList', 'priceListCode', (s) => s.toUpperCase());
      set('price', 'packagePrice', parseAmount);
      set('category', 'category');
      set('description', 'terms');
      for (const [key, field, label] of [['from', 'runsFrom', 'Runs from'], ['until', 'runsUntil', 'Runs until']] as const) {
        const v = first(key);
        if (!v) continue;
        const date = parseDate(v);
        if (date) plain[field] = date;
        else errors.push(`${label} ${v} is not a date: write it day first (1/12/2026) or as 2026-12-01.`);
      }

      // The lines: the file's rows replace the package's items and gifts.
      const items: Record<string, unknown>[] = [];
      const gifts: Record<string, unknown>[] = [];
      groupRows.forEach((r, n) => {
        const v = (key: string) => (r[key] ?? '').trim();
        const kind = lineKindOf(v('line'));
        if (!kind) return void errors.push(`Row ${indexes[n]! + 1}: Line is Item or Gift, not ${v('line')}.`);
        if (!v('item')) return void errors.push(`Row ${indexes[n]! + 1}: give the item code.`);
        const line: Record<string, unknown> = { itemCode: v('item').toUpperCase(), qty: parseAmount(v('qty') || '1'), uomCode: v('unit').toUpperCase() };
        if (kind === 'ITEM') {
          if (v('warranty')) line.warrantyMonths = v('warranty');
          items.push(line);
        } else gifts.push(line);
      });
      // A line without a unit takes the item's base unit.
      const noUnit = [...items, ...gifts].filter((l) => !l.uomCode).map((l) => String(l.itemCode));
      if (noUnit.length) {
        const bases = await this.prisma.mdmItem.findMany({ where: { tenantId, code: { in: noUnit } }, select: { code: true, baseUom: true } });
        for (const l of [...items, ...gifts]) if (!l.uomCode) l.uomCode = bases.find((b) => b.code === l.itemCode)?.baseUom ?? '';
      }
      plain.items = items;
      plain.gifts = gifts;

      const rule = giftRuleOf(first('giftRule'));
      if (rule === undefined) errors.push(`Gift rule ${first('giftRule')} is not one of None, Always or Choose one.`);
      else plain.giftRule = rule ?? (before && !groupRows.some((r) => (r.line ?? '').trim()) ? before.giftRule : gifts.length === 0 ? 'NONE' : gifts.length === 1 ? 'ALWAYS' : 'CHOOSE_ONE');

      const lineText = (r: Record<string, string>) => {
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
      const count = `${items.length} item${items.length === 1 ? '' : 's'}${gifts.length ? `, ${gifts.length} gift${gifts.length === 1 ? '' : 's'}` : ''}`;
      fill({ status: before ? 'update' : 'new', result: before ? updateText(preview.changes) : `New package (${count})`, apply: save });
    }
    return planned;
  }

  /** A stored package as the form's request would send it; its lines are the file's. */
  private requestOf(p: MdmPackage): Record<string, unknown> {
    const dates = this.query.dates(p);
    return {
      name: p.name, uomCode: p.uomCode, salesTaxCode: p.salesTaxCode, priceListCode: p.priceListCode, packagePrice: p.packagePrice.toFixed(2),
      giftRule: p.giftRule, runsFrom: dates.runsFrom, runsUntil: dates.runsUntil,
    };
  }
}
