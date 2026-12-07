import { Injectable } from '@nestjs/common';
import type { RequestContext } from '../../../platform/context/request-context';
import { PrismaService } from '../../../platform/prisma/prisma.service';
import { CORE_PERMISSIONS as P } from '../../core.permissions';
import { CreateGiftEventDto, UpdateGiftEventDto } from '../../gift-events/dto/gift-event.dto';
import { GiftEventsQuery } from '../../gift-events/gift-events.query';
import { GiftEventsService } from '../../gift-events/gift-events.service';
import { parseAmount, parseDate, updateText } from '../imports.rules';
import { problemOf, resultText, validateDto, type Importer, type PlannedRow } from './importer';

const once = <T>(f: () => Promise<T>) => {
  let started: Promise<T> | null = null;
  return () => (started ??= f());
};

/** "All", "All packages" or blank → every package; otherwise codes split by new lines, commas or semicolons. */
export function packagesCell(cell: string): { all: boolean; codes: string[] } {
  const v = cell.trim();
  if (!v || /^all(\s+packages?)?$/i.test(v)) return { all: true, codes: [] };
  return { all: false, codes: [...new Set(v.split(/[\r\n,;]+/).map((s) => s.replace(/^\d+\s*[.)]+\s*/, '').trim().toUpperCase()).filter(Boolean))] };
}

/**
 * Gift events from Excel or CSV (7 Dec 2026): one row per gift; rows with the same event code make one event, whose
 * own details (name, dates, packages) come from its first row with a value. A known code is updated and its gifts and
 * packages replaced by the file's, as saving the form does. Each event is checked by the form's own rules and saved
 * on its own; every row of an event shows the event's outcome.
 */
@Injectable()
export class GiftEventImporter implements Importer {
  readonly permission = P.PRICE_LIST_EDIT;

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: GiftEventsService,
    private readonly query: GiftEventsQuery,
  ) {}

  async plan(ctx: RequestContext, rows: Record<string, string>[]): Promise<PlannedRow[]> {
    const tenantId = ctx.tenantId;
    const codeOf = (r: Record<string, string>) => (r.code ?? '').trim().toUpperCase();
    const groups = new Map<string, number[]>();
    rows.forEach((r, i) => {
      const code = codeOf(r);
      if (code) groups.set(code, [...(groups.get(code) ?? []), i]);
    });
    const existing = await this.prisma.mdmGiftEvent.findMany({ where: { tenantId, code: { in: [...groups.keys()] } } });
    const planned: PlannedRow[] = rows.map((r) => ({ status: 'problem', code: null, display: { code: codeOf(r) || '—', gift: '' }, result: 'Give the event code on every row.' }));

    for (const [code, indexes] of groups) {
      const groupRows = indexes.map((i) => rows[i]!);
      const first = (key: string) => groupRows.map((r) => (r[key] ?? '').trim()).find(Boolean) ?? '';
      const before = existing.find((e) => e.code === code) ?? null;
      const errors: string[] = [];
      const plain: Record<string, unknown> = { code, name: first('name') || before?.name || '' };
      for (const [key, field, label] of [['from', 'runsFrom', 'Runs from'], ['until', 'runsUntil', 'Runs until']] as const) {
        const v = first(key);
        if (!v) {
          if (before) plain[field] = this.query.dates(before)[field];
          continue;
        }
        const date = parseDate(v);
        if (date) plain[field] = date;
        else errors.push(`${label} ${v} is not a date: write it day first (1/12/2026) or as 2026-12-01.`);
      }
      const packages = packagesCell(first('packages'));
      plain.allPackages = packages.all;
      plain.packageCodes = packages.codes;
      const gifts = groupRows
        .filter((r) => (r.gift ?? '').trim())
        .map((r) => ({ itemCode: r.gift!.trim().toUpperCase(), qty: parseAmount((r.qty ?? '').trim() || '1'), uomCode: (r.unit ?? '').trim().toUpperCase() }));
      // A gift without a unit takes the item's base unit.
      const bases = await this.prisma.mdmItem.findMany({ where: { tenantId, code: { in: gifts.map((g) => g.itemCode) } }, select: { code: true, baseUom: true } });
      for (const g of gifts) if (!g.uomCode) g.uomCode = bases.find((b) => b.code === g.itemCode)?.baseUom ?? '';
      plain.gifts = gifts;

      const display = (r: Record<string, string>) => ({ code: before ? code : `New · ${code}`, name: String(plain.name ?? ''), gift: (r.gift ?? '').trim().toUpperCase() || '—' });
      const fill = (row: Omit<PlannedRow, 'display' | 'code'>) => {
        for (const i of indexes) planned[i] = { ...row, code, display: display(rows[i]!) };
      };
      if (errors.length) {
        fill({ status: 'problem', result: resultText(errors[0]!) });
        continue;
      }
      const checked = before ? await validateDto(UpdateGiftEventDto, { ...plain, version: before.version }) : await validateDto(CreateGiftEventDto, plain);
      if (checked.errors.length) {
        fill({ status: 'problem', result: resultText(checked.errors[0]!) });
        continue;
      }
      let preview: Awaited<ReturnType<GiftEventsService['preview']>>;
      try {
        preview = await this.events.preview(ctx, checked.dto, before);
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
        before ? (await this.events.update(ctx, before.id, checked.dto as UpdateGiftEventDto)).code : (await this.events.create(ctx, checked.dto as CreateGiftEventDto)).code,
      );
      fill({ status: before ? 'update' : 'new', result: before ? updateText(preview.changes) : `New gift event (${gifts.length} gift${gifts.length === 1 ? '' : 's'}, ${packages.all ? 'all packages' : `${packages.codes.length} package${packages.codes.length === 1 ? '' : 's'}`})`, apply: save });
    }
    return planned;
  }
}
