import { Inject, Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { MASTER_DATA_PORT, type MasterDataPort } from '../../master-data/master-data.port';
import type { RequestContext } from '../../platform/context/request-context';
import { MY_STATES } from '../../platform/address/address';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { ID_TYPES, TAX_MODES } from '../customers/customers.rules';
import { TYPE_LABEL } from '../items/items.rules';
import { EINVOICE_CLASSIFICATIONS } from '../shared/einvoice-classifications';
import { CURRENCIES } from '../suppliers/suppliers.rules';
import { IMPORT_KIND_DEFINITIONS } from './import-kinds';
import type { ImportKind } from './imports.rules';

/** Rows of the template that get the dropdowns (the header is row 1). */
const ROWS = 2000;

type ListName =
  | 'yesNo' | 'itemType' | 'itemGroups' | 'units' | 'taxCodes' | 'suppliers' | 'notifyTo' | 'classifications'
  | 'branches' | 'priceLists' | 'creditTerms' | 'customerCategories' | 'areas' | 'agents' | 'idTypes' | 'taxModes'
  | 'currencies' | 'items' | 'packageCategories' | 'giftRules' | 'lineKinds' | 'states';

/** Which list each column of each kind picks from; a column without one is typed freely. */
const COLUMN_LISTS: Record<ImportKind, Record<string, ListName>> = {
  customers: {
    branch: 'branches', priceList: 'priceLists', creditTerm: 'creditTerms', category: 'customerCategories', area: 'areas', agent: 'agents',
    allBranches: 'yesNo', idType: 'idTypes', taxMode: 'taxModes', state: 'states',
  },
  suppliers: { walkIn: 'yesNo', paymentTerm: 'creditTerms', currency: 'currencies', idType: 'idTypes' },
  items: {
    group: 'itemGroups', type: 'itemType', baseUnit: 'units', classification: 'classifications', canBuy: 'yesNo', buyToOrder: 'yesNo',
    purchaseUnit: 'units', purchaseTax: 'taxCodes', preferredSupplier: 'suppliers', canSell: 'yesNo', salesUnit: 'units', salesTax: 'taxCodes',
    notifyTo: 'notifyTo', hasTag: 'yesNo',
  },
  prices: { priceList: 'priceLists', item: 'items', unit: 'units' },
  packages: {
    category: 'packageCategories', packageUnit: 'units', salesTax: 'taxCodes', priceList: 'priceLists', giftRule: 'giftRules', line: 'lineKinds',
    item: 'items', unit: 'units',
  },
  giftEvents: { gift: 'items', unit: 'units' },
};

const LIST_TITLES: Record<ListName, string> = {
  yesNo: 'Yes / No', itemType: 'Item types', itemGroups: 'Item groups', units: 'Units', taxCodes: 'Tax codes', suppliers: 'Suppliers',
  notifyTo: 'Warranty notify to', classifications: 'e-Invoice classifications', branches: 'Branches', priceLists: 'Price lists',
  creditTerms: 'Credit terms', customerCategories: 'Customer categories', areas: 'Areas', agents: 'Sales agents', idTypes: 'ID types',
  taxModes: 'Tax modes', currencies: 'Currencies', items: 'Items', packageCategories: 'Package categories', giftRules: 'Gift rules',
  lineKinds: 'Line', states: 'States',
};

/**
 * C14 templates as Excel (7 Dec 2026, the user's OK for exceljs): the kind's columns, with a dropdown on every column
 * that picks from a list, filled from Core as it is at download (a hidden Lists sheet), and a How to fill sheet. The
 * values offered are the ones the import reads back, so a pick never comes back as a problem for its spelling.
 */
@Injectable()
export class ImportTemplatesService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(MASTER_DATA_PORT) private readonly masterData: MasterDataPort,
  ) {}

  async template(ctx: RequestContext, kind: ImportKind): Promise<Buffer> {
    const def = IMPORT_KIND_DEFINITIONS[kind];
    const wanted = COLUMN_LISTS[kind];
    const lists = await this.lists(ctx.tenantId, new Set(Object.values(wanted)));

    const book = new ExcelJS.Workbook();
    book.creator = 'Zora Pro ERP';
    const sheet = book.addWorksheet(def.label, { views: [{ state: 'frozen', ySplit: 1 }] });
    const help = book.addWorksheet('How to fill');
    const store = book.addWorksheet('Lists', { state: 'veryHidden' });

    // The lists, one per column of the hidden sheet.
    const ranges = new Map<ListName, string>();
    [...lists.keys()].forEach((name, i) => {
      const values = lists.get(name)!;
      const col = store.getColumn(i + 1);
      col.values = [LIST_TITLES[name], ...values];
      const letter = col.letter;
      ranges.set(name, values.length ? `Lists!$${letter}$2:$${letter}$${values.length + 1}` : '');
    });

    // The columns, with their dropdowns.
    sheet.columns = def.columns.map((c) => ({ header: c.header, key: c.key, width: Math.max(12, Math.min(40, c.header.length + 4)) }));
    const head = sheet.getRow(1);
    head.font = { bold: true };
    head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEFF3F8' } };
    head.alignment = { vertical: 'middle' };
    def.columns.forEach((c, i) => {
      const name = wanted[c.key];
      const range = name ? ranges.get(name) : undefined;
      const column = sheet.getColumn(i + 1);
      if (c.key === 'description' || c.key.endsWith('Address')) column.alignment = { wrapText: true, vertical: 'top' };
      if (!name || !range) return;
      // One validation for the whole column range: exceljs's merging of cell-by-cell ones gives overlapping ranges.
      (sheet as unknown as { dataValidations: { add(address: string, v: ExcelJS.DataValidation): void } }).dataValidations.add(`${column.letter}2:${column.letter}${ROWS}`, {
        type: 'list',
        allowBlank: true,
        formulae: [range],
        showErrorMessage: true,
        errorStyle: 'stop',
        errorTitle: c.header,
        error: 'Pick from the list. To use something new, add it in Zora first and download the template again.',
      });
    });

    // How to fill: the kind's note, and which columns pick from a list.
    help.getColumn(1).width = 28;
    help.getColumn(2).width = 90;
    help.addRow([`${def.label} import`]).font = { bold: true, size: 13 };
    help.addRow([]);
    help.addRow(['', def.note]).getCell(2).alignment = { wrapText: true };
    help.addRow(['', 'Fill the first sheet, one row per record, and upload it in Core › Import. Check saves nothing; Load saves the rows that pass.']).getCell(2).alignment = { wrapText: true };
    help.addRow([]);
    help.addRow(['Column', 'How to fill it']).font = { bold: true };
    for (const c of def.columns) {
      const name = wanted[c.key];
      const count = name ? lists.get(name)?.length ?? 0 : 0;
      help.addRow([c.header, name ? (count ? `Pick from the list (${LIST_TITLES[name]}, ${count})` : `Nothing on the ${LIST_TITLES[name]} list yet: add it in Zora first`) : 'Type it']);
    }

    return Buffer.from(await book.xlsx.writeBuffer());
  }

  /** The values of each list wanted, as the import reads them back. */
  private async lists(tenantId: string, names: Set<ListName>): Promise<Map<ListName, string[]>> {
    const out = new Map<ListName, string[]>();
    const where = { tenantId, isActive: true };
    const add = async (name: ListName, load: () => Promise<string[]> | string[]) => {
      if (names.has(name)) out.set(name, await load());
    };
    await add('yesNo', () => ['Yes', 'No']);
    await add('itemType', () => Object.values(TYPE_LABEL));
    await add('itemGroups', async () => (await this.prisma.mdmItemGroup.findMany({ where, orderBy: { name: 'asc' } })).map((g) => g.name));
    await add('units', async () => (await this.prisma.mdmUom.findMany({ where, orderBy: { code: 'asc' } })).map((u) => u.code));
    await add('taxCodes', async () => (await this.prisma.mdmTaxCode.findMany({ where, distinct: ['code'], orderBy: { code: 'asc' } })).map((t) => t.code));
    await add('suppliers', async () => (await this.prisma.mdmSupplier.findMany({ where: { tenantId, status: 'ACTIVE' }, orderBy: { code: 'asc' } })).map((s) => s.code));
    await add('notifyTo', async () => {
      const [roles, users] = await Promise.all([this.masterData.listRoles(tenantId), this.masterData.listUsers(tenantId)]);
      return [...roles.map((r) => `Role · ${r.name}`), ...users.filter((u) => u.isActive).map((u) => u.name)];
    });
    await add('classifications', () => EINVOICE_CLASSIFICATIONS.map((c) => `${c.code} ${c.name}`));
    await add('branches', async () => (await this.masterData.listBranches(tenantId)).filter((b) => b.isActive).map((b) => b.code));
    await add('priceLists', async () => (await this.prisma.mdmPriceList.findMany({ where, orderBy: { code: 'asc' } })).map((p) => p.code));
    await add('creditTerms', async () => (await this.prisma.mdmCreditTerm.findMany({ where, orderBy: { days: 'asc' } })).map((t) => t.name));
    await add('customerCategories', async () => (await this.prisma.mdmCustomerCategory.findMany({ where, orderBy: { name: 'asc' } })).map((c) => c.name));
    await add('areas', async () => (await this.prisma.mdmArea.findMany({ where, orderBy: { name: 'asc' } })).map((a) => a.name));
    await add('agents', async () => (await this.masterData.listUsers(tenantId)).filter((u) => u.isActive && u.roles.includes('SALES_AGENT')).map((u) => u.code));
    await add('idTypes', () => [...ID_TYPES]);
    await add('states', () => [...MY_STATES]);
    await add('taxModes', () => TAX_MODES.map((m) => m.charAt(0) + m.slice(1).toLowerCase()));
    await add('currencies', () => [...CURRENCIES]);
    await add('items', async () => (await this.prisma.mdmItem.findMany({ where: { tenantId, status: 'ACTIVE' }, orderBy: { code: 'asc' }, select: { code: true } })).map((i) => i.code));
    await add('packageCategories', async () => (await this.prisma.mdmPackageCategory.findMany({ where, orderBy: { name: 'asc' } })).map((c) => c.name));
    await add('giftRules', () => ['None', 'Always', 'Choose 1', 'Choose 2', 'Choose 3']);
    await add('lineKinds', () => ['Item', 'Gift']);
    return out;
  }
}

/** A cell as the import reads it: text as typed, a number without separators, a date as 2026-12-01, Yes/No for a tick. */
function cellText(cell: ExcelJS.Cell): string {
  const v = cell.value;
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'number') return String(v);
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'string') return v;
  if (typeof v === 'object') {
    if ('richText' in v) return v.richText.map((t) => t.text).join('');
    if ('result' in v) return v.result === undefined || v.result === null ? '' : v.result instanceof Date ? v.result.toISOString().slice(0, 10) : String(v.result);
    if ('text' in v) return String(v.text);
  }
  return cell.text ?? '';
}

/**
 * Every visible sheet of an .xlsx as rows of text (7 Dec 2026), for a list a company keeps on several sheets, like the
 * postcodes one sheet per area. Empty rows at the end of each sheet left out.
 */
export async function readXlsxSheets(buffer: Buffer): Promise<{ name: string; rows: string[][] }[]> {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(buffer as unknown as ArrayBuffer);
  return book.worksheets
    .filter((s) => s.state === 'visible' && s.name !== 'How to fill')
    .map((sheet) => {
      const width = sheet.columnCount;
      const rows: string[][] = [];
      sheet.eachRow({ includeEmpty: true }, (row, n) => {
        const cells: string[] = [];
        for (let c = 1; c <= width; c++) cells.push(cellText(row.getCell(c)));
        rows[n - 1] = cells;
      });
      const filled = Array.from(rows, (r) => r ?? []);
      while (filled.length && filled[filled.length - 1]!.every((c) => !c.trim())) filled.pop();
      return { name: sheet.name, rows: filled };
    });
}

/** The first visible sheet of an .xlsx as rows of text, the way a CSV is read; empty rows at the end left out. */
export async function readXlsx(buffer: Buffer): Promise<string[][]> {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(buffer as unknown as ArrayBuffer);
  const sheet = book.worksheets.find((s) => s.state === 'visible' && s.name !== 'How to fill') ?? book.worksheets[0];
  if (!sheet) return [];
  const width = sheet.columnCount;
  const rows: string[][] = [];
  sheet.eachRow({ includeEmpty: true }, (row, n) => {
    const cells: string[] = [];
    for (let c = 1; c <= width; c++) cells.push(cellText(row.getCell(c)));
    rows[n - 1] = cells;
  });
  const filled = Array.from(rows, (r) => r ?? []);
  while (filled.length && filled[filled.length - 1]!.every((c) => !c.trim())) filled.pop();
  return filled;
}
