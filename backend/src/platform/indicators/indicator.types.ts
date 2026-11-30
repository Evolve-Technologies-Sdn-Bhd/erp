import type { RequestContext } from '../context/request-context';

/**
 * Dashboard indicators (SRS RPT-035 to RPT-039): the cards a person picks for a module's home page. Each module
 * declares its own and calculates them itself; the platform keeps the list and each person's layout. No business rules.
 */

/** What a card draws. A chart is drawn the way the person picks from its views (bar, donut …). */
export type IndicatorKind = 'table' | 'list' | 'bars' | 'columns' | 'chart';

/** How a chart can be drawn (the MES design's chart types). */
export const CHART_VIEWS = ['bar', 'hbar', 'line', 'area', 'donut', 'gauge', 'number', 'table'] as const;
export type ChartView = (typeof CHART_VIEWS)[number];

/** One series of a chart: a value per category, money and quantities as strings. */
export interface ChartSeries {
  name: string;
  data: string[];
}

/** How bar and column values read: money (RM), a count, or a quantity. */
export type IndicatorUnit = 'money' | 'count' | 'qty';

export type ChipGroup = 'draft' | 'pending' | 'released' | 'partial' | 'done' | 'cancelled';

export interface IndicatorLink {
  label: string;
  to: string;
}

/** A status chip. Without a label, the screen names a known status itself (RELEASED → Released). */
export interface IndicatorChip {
  status: string;
  label?: string;
  group?: ChipGroup;
}

/** One table cell. Money and quantities stay strings; the screen formats them. */
export interface TableCell {
  text?: string;
  to?: string;
  strong?: boolean;
  money?: string;
  /** "0 / 230" */
  progress?: { done: string; of: string };
  chip?: IndicatorChip;
}

export type IndicatorData =
  | { kind: 'table'; columns: { key: string; label: string; num?: boolean }[]; rows: { id: string; cells: Record<string, TableCell> }[] }
  | { kind: 'list'; items: { id: string; title: string; sub?: string; aside?: string; chip?: IndicatorChip; to?: string }[] }
  | {
      kind: 'bars';
      unit: IndicatorUnit;
      rows: { key: string; label: string; value: string; sub?: string; tone?: 'primary' | 'muted' | 'warning' | 'danger'; to?: string }[];
    }
  | { kind: 'columns'; unit: IndicatorUnit; points: { month: string; value: string }[] }
  | ChartData;

/**
 * Numbers by category, drawn as the person picks (bar, line, donut …). Categories are months ("2026-09", with
 * `dateAxis`) or names. The screen formats every value; the totals come from the server as they are.
 */
export interface ChartData {
  kind: 'chart';
  unit: IndicatorUnit;
  /** What is counted: "Ordered", "Quotations". */
  measure: string;
  /** Which way is good news, for the change against the period before. */
  better?: 'up' | 'down';
  categories: string[];
  series: ChartSeries[];
  /** Every series added up, over every category. */
  total: string;
  /** The same total for the period before, for the change ("▲ 12%"). */
  previous?: string | null;
  /** A goal for the total (a gauge); with none, a gauge measures against `previous`. */
  target?: string | null;
  /** "the month before", what `previous` covers, said after the change. */
  compareText?: string;
  /** Categories are months, oldest first. */
  dateAxis?: boolean;
  /** Several series add up (stacked columns), rather than standing side by side. */
  stacked?: boolean;
  /** A dashed average line over the columns. */
  average?: boolean;
  /** A page for each category, in the same order. */
  links?: (string | null)[];
  /** What each category means, for parts of a whole: its colour is then fixed (out of stock red, in stock green …). */
  tones?: ChartTone[];
}

/** A colour with a meaning, for a part of a whole. */
export type ChartTone = 'good' | 'warning' | 'bad' | 'muted';

/** What a card's calculation gives back. */
export interface IndicatorResult {
  data: IndicatorData;
  /** "2026-09": the screen shows the month after the title ("Ordered by agent · September"). */
  month?: string;
  note?: string;
}

export interface IndicatorDef {
  /** "sales.top_customers" */
  key: string;
  title: string;
  /** One line for the Add chart list. */
  description: string;
  kind: IndicatorKind;
  /** A table that takes the height of two cards. */
  wide?: boolean;
  /** A chart's views, the first the one it starts with. */
  views?: ChartView[];
  /** The card's size on a grid board of 12 columns, rows of 88px: w 3–12, h 2–8. */
  size?: { w: number; h: number };
  /** Shown only to someone who holds it (RPT-036). */
  permission: string;
  link?: IndicatorLink;
  /** What the card says when there is nothing to show. */
  empty: string;
  /** Runs inside the person's request, so the data scopes apply to it (RPT-036). */
  compute(ctx: RequestContext): Promise<IndicatorResult>;
}

/** A module's home dashboard: its indicators and the cards a person starts with. */
export interface IndicatorBoard {
  /** "sales", the board's key in the URL and in sys_user_dashboard */
  key: string;
  defaults: { cols: 2 | 3; cards: string[]; grid?: GridItem[] };
  indicators: IndicatorDef[];
}

/** Where a card sits on a grid board, and the view the person picked for a chart. */
export interface GridItem {
  key: string;
  x: number;
  y: number;
  w: number;
  h: number;
  view?: ChartView;
}
