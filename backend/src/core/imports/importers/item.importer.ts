import { Inject, Injectable } from '@nestjs/common';
import { MASTER_DATA_PORT, type MasterDataPort } from '../../../master-data/master-data.port';
import type { MdmItem, MdmUomConversion } from '@prisma/client';
import type { RequestContext } from '../../../platform/context/request-context';
import { PrismaService } from '../../../platform/prisma/prisma.service';
import { CORE_PERMISSIONS as P } from '../../core.permissions';
import { CreateItemDto, UpdateItemDto } from '../../items/dto/item.dto';
import { ITEM_TYPES, TYPE_LABEL, type Conversion } from '../../items/items.rules';
import { ItemsService } from '../../items/items.service';
import { duplicateOf, parseAmount, parseYesNo } from '../imports.rules';
import { finder, outcome, problem, validateDto, type ImportOptions, type Importer, type PlannedRow } from './importer';

const conversionOf = (c: MdmUomConversion): Conversion => ({ fromUom: c.fromUom, toUom: c.toUom, factor: c.factor.toString() });

/** A stored item as the form's request would send it, with its conversions unchanged. */
function requestOf(i: MdmItem, conversions: Conversion[]): Record<string, unknown> {
  return {
    name: i.name,
    itemGroup: i.itemGroup,
    type: i.type,
    baseUom: i.baseUom,
    barcode: i.barcode,
    einvoiceClassification: i.einvoiceClassification,
    isPurchasable: i.isPurchasable,
    isBuyToOrder: i.isBuyToOrder,
    purchaseUom: i.purchaseUom,
    purchaseTaxCode: i.purchaseTaxCode,
    preferredSupplierCode: i.preferredSupplierCode,
    reorderLevel: i.reorderLevel?.toString() ?? null,
    packSize: i.packSize.toString(),
    isSellable: i.isSellable,
    salesUom: i.salesUom,
    salesTaxCode: i.salesTaxCode,
    standardCost: i.standardCost?.toString() ?? null,
    description: i.description,
    serviceIntervalMonths: i.serviceIntervalMonths,
    warrantyMonths: i.warrantyMonths,
    warrantyNotifyTo: i.warrantyNotifyTo,
    warrantyNotifyDays: i.warrantyNotifyDays,
    hasTag: i.hasTag,
    conversions: conversions.map((c) => ({ ...c, factor: String(c.factor) })),
  };
}

/** "Non-stock", "non stock", "NON_STOCK" → NON_STOCK */
const typeFinder = finder([...ITEM_TYPES], (t) => [t, TYPE_LABEL[t], TYPE_LABEL[t].replace('-', ' '), TYPE_LABEL[t].replace('-', '')]);

/** Items from CSV (C14): items keep the code typed; a known code updates the item, a new one adds it (rule 12). */
@Injectable()
export class ItemImporter implements Importer {
  readonly permission = P.ITEM_EDIT;

  constructor(
    private readonly prisma: PrismaService,
    private readonly items: ItemsService,
    @Inject(MASTER_DATA_PORT) private readonly masterData: MasterDataPort,
  ) {}

  async plan(ctx: RequestContext, fileRows: Record<string, string>[], options?: ImportOptions): Promise<PlannedRow[]> {
    const tenantId = ctx.tenantId;
    const where = { tenantId };
    // A stock list kept elsewhere (7 Dec 2026): no Name column, the name is Description's first line, and a row with no
    // code carries more lines of the description above it.
    const nameFromDescription = !!options?.columns && !options.columns.has('name') && options.columns.has('description');
    const { rows, partOf } = nameFromDescription ? foldDescriptions(fileRows) : { rows: fileRows, partOf: fileRows.map(() => null) };
    const codes = rows.map((r) => r.code!.trim().toUpperCase() || null);
    const known = codes.filter((c): c is string => !!c);
    const [existing, conversions, groups, units, taxes, suppliers] = await Promise.all([
      this.prisma.mdmItem.findMany({ where: { tenantId, code: { in: known } } }),
      this.prisma.mdmUomConversion.findMany({ where: { tenantId, itemCode: { in: known } } }),
      this.prisma.mdmItemGroup.findMany({ where }),
      this.prisma.mdmUom.findMany({ where, select: { code: true } }),
      this.prisma.mdmTaxCode.findMany({ where, select: { code: true }, distinct: ['code'] }),
      this.prisma.mdmSupplier.findMany({ where, select: { code: true } }),
    ]);
    const item = new Map(existing.map((i) => [i.code, i]));
    const group = finder(groups, (g) => [g.name]);
    const unit = finder(units, (u) => [u.code]);
    const tax = finder(taxes, (t) => [t.code]);
    const supplier = finder(suppliers, (s) => [s.code]);
    const dupes = duplicateOf(codes);
    // Warranty notify to: a role (its code or name) or a person (their code or name), as the item form offers them.
    const [roles, users] = await Promise.all([this.masterData.listRoles(tenantId), this.masterData.listUsers(tenantId)]);
    const notify = finder(
      [...roles.map((r) => ({ value: `ROLE:${r.code}`, keys: [r.code, r.name, `Role · ${r.name}`] })), ...users.filter((u) => u.isActive).map((u) => ({ value: `USER:${u.code}`, keys: [u.code, u.name] }))],
      (n) => n.keys,
    );

    const planned: PlannedRow[] = [];
    for (const [i, row] of rows.entries()) {
      const v = (key: string) => (row[key] ?? '').trim();
      const code = codes[i];
      const above = partOf[i];
      if (above !== null && above !== undefined) {
        planned.push({ status: 'unchanged', code: codes[above], display: { code: codes[above] ?? '', name: v('description').slice(0, 60) }, result: `Description of ${codes[above]} (row ${above + 1})` });
        continue;
      }
      if (!code) {
        planned.push(problem('Give the item code: items keep the code you type.'));
        continue;
      }
      if (dupes[i] !== null) {
        planned.push(problem(`Row ${dupes[i]! + 1} already has ${code}.`));
        continue;
      }
      const before = item.get(code);
      const beforeConversions = before ? conversions.filter((c) => c.itemCode === code).map(conversionOf) : [];
      const plain: Record<string, unknown> = before
        ? requestOf(before, beforeConversions)
        : { code, type: 'STOCK', isPurchasable: true, isBuyToOrder: false, isSellable: false, packSize: '1', conversions: [] };
      const errors: string[] = [];
      const text = (key: string, field: string, f: (s: string) => string = (s) => s) => {
        if (v(key)) plain[field] = f(v(key));
      };
      const pick = <T>(key: string, find: (value: string) => T | undefined, words: string, set: (found: T) => void) => {
        if (!v(key)) return;
        const found = find(v(key));
        if (found) set(found);
        else errors.push(words.replace('%', v(key)));
      };
      const yesNo = (key: string, field: string, label: string) => {
        if (!v(key)) return;
        const value = parseYesNo(v(key));
        if (value === undefined) errors.push(`${label} must be Yes or No.`);
        else plain[field] = value;
      };
      text('name', 'name');
      pick('group', group, 'Item group % is not on the item groups list.', (g) => (plain.itemGroup = g.name));
      pick('type', typeFinder, 'Type % is not one of Stock, Non-stock, Service or Asset.', (t) => (plain.type = t));
      pick('baseUnit', unit, 'Unit % is not in Master Data.', (u) => (plain.baseUom = u.code));
      pick('purchaseUnit', unit, 'Unit % is not in Master Data.', (u) => (plain.purchaseUom = u.code));
      pick('salesUnit', unit, 'Unit % is not in Master Data.', (u) => (plain.salesUom = u.code));
      pick('purchaseTax', tax, 'Tax code % is not in Master Data.', (t) => (plain.purchaseTaxCode = t.code));
      pick('salesTax', tax, 'Tax code % is not in Master Data.', (t) => (plain.salesTaxCode = t.code));
      pick('preferredSupplier', supplier, 'Supplier % is not in Master Data.', (s) => (plain.preferredSupplierCode = s.code));
      text('barcode', 'barcode');
      // The template offers "022 Others"; the code is what is kept.
      text('classification', 'einvoiceClassification', (s) => s.split(/\s+/)[0]!);
      yesNo('canBuy', 'isPurchasable', 'Can be bought');
      yesNo('buyToOrder', 'isBuyToOrder', 'Buy to order');
      yesNo('canSell', 'isSellable', 'Can be sold');
      text('reorderLevel', 'reorderLevel', parseAmount);
      text('packSize', 'packSize', parseAmount);
      text('standardCost', 'standardCost', parseAmount);
      // Added since the import was built (5 Dec 2026).
      text('description', 'description');
      text('serviceEvery', 'serviceIntervalMonths');
      text('warranty', 'warrantyMonths');
      text('notifyDays', 'warrantyNotifyDays');
      yesNo('hasTag', 'hasTag', 'Has an RFID tag');
      pick('notifyTo', notify, 'Warranty notify to % is not a role or a person in Configuration.', (n) => (plain.warrantyNotifyTo = n.value));

      // A new item takes its group's defaults where the file leaves the cell blank (7 Dec 2026).
      if (!before) {
        const g = groups.find((x) => x.name === plain.itemGroup);
        const blank = (key: string) => !v(key);
        if (g) {
          if (g.defaultType && blank('type')) plain.type = g.defaultType;
          if (g.defaultCanBuy !== null && blank('canBuy')) plain.isPurchasable = g.defaultCanBuy;
          if (g.defaultPurchaseTax && blank('purchaseTax')) plain.purchaseTaxCode = g.defaultPurchaseTax;
          if (g.defaultCanSell !== null && blank('canSell')) plain.isSellable = g.defaultCanSell;
          if (g.defaultSalesTax && blank('salesTax')) plain.salesTaxCode = g.defaultSalesTax;
          if (g.defaultHasTag !== null && blank('hasTag')) plain.hasTag = g.defaultHasTag;
        }
      }

      const display = {
        code: before ? code : `New · ${code}`,
        name: String(plain.name ?? ''),
        group: String(plain.itemGroup ?? v('group')),
        baseUnit: String(plain.baseUom ?? v('baseUnit')),
        purchaseTax: plain.isPurchasable ? String(plain.purchaseTaxCode ?? '—') : '—',
        salesTax: plain.isSellable ? String(plain.salesTaxCode ?? '—') : '—',
      };
      if (errors.length) {
        planned.push({ ...problem(errors[0]!), code, display });
        continue;
      }
      const checked = before ? await validateDto(UpdateItemDto, { ...plain, version: before.version }) : await validateDto(CreateItemDto, plain);
      if (checked.errors.length) {
        planned.push({ ...problem(checked.errors[0]!), code, display });
        continue;
      }
      const preview = await this.items.preview(ctx, checked.dto, before ?? null, beforeConversions);
      planned.push({
        ...outcome(preview, !before, 'item'),
        code,
        display,
        apply: before
          ? async () => (await this.items.update(ctx, before.id, checked.dto as UpdateItemDto)).code
          : async () => (await this.items.create(ctx, checked.dto as CreateItemDto)).code,
      });
    }
    // A description line goes back with its item when the item has a problem, so the fixed file comes back whole.
    partOf.forEach((above, i) => {
      if (above === null || above === undefined || planned[above]?.status !== 'problem') return;
      planned[i] = { ...planned[i]!, status: 'problem', result: `Goes with ${codes[above]} (row ${above + 1}), which has a problem` };
    });
    return planned;
  }
}

/**
 * A stock list's layout (7 Dec 2026): the first line of Description is the name and the rest its description; a row
 * with no code adds its Description to the item above. Returns one row per file row: the item rows carry the folded
 * name and description, and each folded row points at its item's row.
 */
export function foldDescriptions(fileRows: Record<string, string>[]): { rows: Record<string, string>[]; partOf: (number | null)[] } {
  const rows = fileRows.map((r) => ({ ...r }));
  const partOf: (number | null)[] = rows.map(() => null);
  const extra = new Map<number, string[]>();
  let last: number | null = null;
  rows.forEach((r, i) => {
    const code = (r.code ?? '').trim();
    const text = (r.description ?? '').trim();
    if (code) {
      last = i;
      const lines = text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      r.name = lines[0] ?? '';
      extra.set(i, lines.slice(1));
      return;
    }
    if (last !== null && text && Object.entries(r).every(([k, v]) => k === 'description' || !(v ?? '').trim())) {
      partOf[i] = last;
      extra.get(last)!.push(text);
    }
  });
  for (const [i, lines] of extra) rows[i]!.description = lines.join('\n');
  return { rows, partOf };
}
