/**
 * A person's home dashboard layout (SRS RPT-039): which cards, in which order, in 2 or 3 columns. Pure.
 */
import type { FieldError } from '../http/errors';
import type { ChartView, GridItem, IndicatorDef } from './indicator.types';

/** More cards than this stops being a summary. */
export const MAX_CARDS = 12;

export const COLUMN_CHOICES = [2, 3] as const;

export interface BoardLayout {
  cols: 2 | 3;
  cards: string[];
}

/** What is wrong with a layout someone wants to save, against the cards they may use. */
export function layoutErrors(layout: BoardLayout, allowed: ReadonlySet<string>): FieldError[] {
  const errors: FieldError[] = [];
  if (!(COLUMN_CHOICES as readonly number[]).includes(layout.cols)) errors.push({ field: 'cols', message: 'Pick 2 or 3 columns.' });
  if (layout.cards.length > MAX_CARDS) errors.push({ field: 'cards', message: `A dashboard holds at most ${MAX_CARDS} charts. Remove one first.` });
  const twice = layout.cards.filter((k, i) => layout.cards.indexOf(k) !== i);
  if (twice.length) errors.push({ field: 'cards', message: `A chart can be on the dashboard once (${[...new Set(twice)].join(', ')}).` });
  const unknown = layout.cards.filter((k) => !allowed.has(k));
  if (unknown.length) errors.push({ field: 'cards', message: `${unknown.join(', ')} ${unknown.length === 1 ? 'is not a chart' : 'are not charts'} you can add here.` });
  return errors;
}

/**
 * The layout to show: the saved one, or the module's default when there is none. Cards the person may no longer see
 * (a role taken away) or that the module no longer offers are left out without an error.
 */
export function effectiveLayout(
  saved: { cols: number; cards: unknown } | null,
  defaults: BoardLayout,
  allowed: ReadonlySet<string>,
): { layout: BoardLayout; isDefault: boolean } {
  if (!saved) return { layout: { cols: defaults.cols, cards: defaults.cards.filter((k) => allowed.has(k)) }, isDefault: true };
  // A grid board keeps its cards as places ({ key, x, y … }): their keys, in reading order.
  const cards = Array.isArray(saved.cards) ? keysOf(saved.cards).filter((k) => allowed.has(k)) : [];
  return { layout: { cols: saved.cols === 3 ? 3 : 2, cards: [...new Set(cards)] }, isDefault: false };
}

// ── Grid boards: each card has a place and a size, and a chart the view the person picked ──

export const GRID_COLS = 12;
export const MIN_W = 3;
export const MIN_H = 2;
export const MAX_H = 8;

/** What a card needs to be placed: its size and, for a chart, its views. */
export type PlaceableDef = Pick<IndicatorDef, 'key' | 'kind' | 'wide' | 'views' | 'size'>;

/** A card's size when its module gives none: a table wide and tall, anything else a third of the width. */
export function sizeOf(def: PlaceableDef): { w: number; h: number } {
  if (def.size) return def.size;
  if (def.kind === 'table') return { w: 8, h: 5 };
  return { w: 4, h: def.kind === 'list' ? 5 : 4 };
}

function isPlace(v: unknown): v is { key: unknown; x: unknown; y: unknown; w: unknown; h: unknown; view?: unknown } {
  return typeof v === 'object' && v !== null && 'key' in v;
}

/** The card keys of a saved board, old (a list of keys) or grid (places), top to bottom, left to right. */
export function keysOf(cards: unknown[]): string[] {
  const places = cards.filter(isPlace);
  const ordered = places.length
    ? [...places].sort((a, b) => Number(a.y) - Number(b.y) || Number(a.x) - Number(b.x)).map((p) => p.key)
    : cards;
  return [...new Set(ordered.filter((k): k is string => typeof k === 'string'))];
}

/**
 * Cards in order, laid out left to right in rows of 12 columns; a card that does not fit starts the next row, which
 * begins under the tallest card of the row before.
 */
export function autoPlace(defs: PlaceableDef[]): GridItem[] {
  const out: GridItem[] = [];
  let x = 0;
  let y = 0;
  let rowH = 0;
  for (const d of defs) {
    const { w, h } = sizeOf(d);
    if (x + w > GRID_COLS) {
      x = 0;
      y += rowH;
      rowH = 0;
    }
    out.push({ key: d.key, x, y, w, h });
    x += w;
    rowH = Math.max(rowH, h);
  }
  return out;
}

const whole = (v: unknown, lo: number, hi: number): number | null => {
  const n = Number(v);
  return Number.isInteger(n) && n >= lo && n <= hi ? n : null;
};

/** What is wrong with a grid someone wants to save, against the cards they may use. */
export function gridErrors(items: GridItem[], allowed: ReadonlyMap<string, PlaceableDef>): FieldError[] {
  const errors: FieldError[] = [];
  if (items.length > MAX_CARDS) errors.push({ field: 'items', message: `A dashboard holds at most ${MAX_CARDS} charts. Remove one first.` });
  const keys = items.map((i) => i.key);
  const twice = keys.filter((k, i) => keys.indexOf(k) !== i);
  if (twice.length) errors.push({ field: 'items', message: `A chart can be on the dashboard once (${[...new Set(twice)].join(', ')}).` });
  const unknown = keys.filter((k) => !allowed.has(k));
  if (unknown.length) errors.push({ field: 'items', message: `${unknown.join(', ')} ${unknown.length === 1 ? 'is not a chart' : 'are not charts'} you can add here.` });
  for (const i of items) {
    const w = whole(i.w, MIN_W, GRID_COLS);
    const h = whole(i.h, MIN_H, MAX_H);
    const x = whole(i.x, 0, GRID_COLS - MIN_W);
    if (w === null || h === null || x === null || whole(i.y, 0, 999) === null || x + w > GRID_COLS) {
      errors.push({ field: 'items', message: `${i.key} does not fit the board: ${MIN_W} to ${GRID_COLS} columns wide, ${MIN_H} to ${MAX_H} rows high.` });
    }
    const def = allowed.get(i.key);
    if (i.view && def && !(def.views ?? []).includes(i.view)) errors.push({ field: 'items', message: `${def.key} cannot be shown as ${i.view}.` });
  }
  return errors;
}

/**
 * The grid to show: the saved one, or the module's default when there is none. A board saved before grids (a list of
 * keys) is laid out in that order, unless the module now gives a default grid: then that grid is shown. Cards the person may no longer see are left out, and a place that no longer fits is
 * put back in range, without an error; a view the chart no longer offers falls back to its first.
 */
export function effectiveGrid(
  saved: { cards: unknown } | null,
  defaults: { cards: string[]; grid?: GridItem[] },
  allowed: ReadonlyMap<string, PlaceableDef>,
): { items: GridItem[]; isDefault: boolean } {
  if (!saved) {
    const items = defaults.grid
      ? defaults.grid.filter((g) => allowed.has(g.key))
      : autoPlace(defaults.cards.filter((k) => allowed.has(k)).map((k) => allowed.get(k)!));
    return { items, isDefault: true };
  }
  const cards: unknown[] = Array.isArray(saved.cards) ? saved.cards : [];
  // A board redrawn as a grid starts again from its new default: a list saved for the old columns would hide it.
  if (defaults.grid && cards.length && !cards.some(isPlace)) return effectiveGrid(null, defaults, allowed);
  if (!cards.some(isPlace)) return { items: autoPlace(keysOf(cards).filter((k) => allowed.has(k)).map((k) => allowed.get(k)!)), isDefault: false };
  const seen = new Set<string>();
  const items: GridItem[] = [];
  for (const c of cards.filter(isPlace)) {
    if (typeof c.key !== 'string' || seen.has(c.key) || !allowed.has(c.key)) continue;
    seen.add(c.key);
    const def = allowed.get(c.key)!;
    const size = sizeOf(def);
    const w = whole(c.w, MIN_W, GRID_COLS) ?? size.w;
    const h = whole(c.h, MIN_H, MAX_H) ?? size.h;
    const x = Math.min(whole(c.x, 0, GRID_COLS) ?? 0, GRID_COLS - w);
    const y = whole(c.y, 0, 999) ?? 0;
    const view = typeof c.view === 'string' && (def.views ?? []).includes(c.view as ChartView) ? (c.view as ChartView) : undefined;
    items.push({ key: c.key, x, y, w, h, ...(view && { view }) });
  }
  return { items, isDefault: false };
}
