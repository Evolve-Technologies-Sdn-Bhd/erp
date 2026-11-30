import { api } from './http'

/** Home dashboards (SRS RPT-035 to RPT-039): a person's charts on a module home. Same shape for every module. */

export type IndicatorKind = 'table' | 'list' | 'bars' | 'columns' | 'chart'
/** How a chart can be drawn (the MES design's chart types). */
export type ChartView = 'bar' | 'hbar' | 'line' | 'area' | 'donut' | 'gauge' | 'number' | 'table'
export type IndicatorUnit = 'money' | 'count' | 'qty'
export type ChipGroup = 'draft' | 'pending' | 'released' | 'partial' | 'done' | 'cancelled'

export interface IndicatorChip {
  status: string
  label?: string
  group?: ChipGroup
}

export interface TableCell {
  text?: string
  to?: string
  strong?: boolean
  money?: string
  progress?: { done: string; of: string }
  chip?: IndicatorChip
}

export type IndicatorData =
  | { kind: 'table'; columns: { key: string; label: string; num?: boolean }[]; rows: { id: string; cells: Record<string, TableCell> }[] }
  | { kind: 'list'; items: { id: string; title: string; sub?: string; aside?: string; chip?: IndicatorChip; to?: string }[] }
  | {
      kind: 'bars'
      unit: IndicatorUnit
      rows: { key: string; label: string; value: string; sub?: string; tone?: 'primary' | 'muted' | 'warning' | 'danger'; to?: string }[]
    }
  | { kind: 'columns'; unit: IndicatorUnit; points: { month: string; value: string }[] }
  | ChartData

/** Numbers by category, drawn as the person picks. Values are strings; the screen formats them. */
export interface ChartData {
  kind: 'chart'
  unit: IndicatorUnit
  measure: string
  better?: 'up' | 'down'
  /** Months ("2026-09", with dateAxis) or names */
  categories: string[]
  series: { name: string; data: string[] }[]
  total: string
  previous?: string | null
  target?: string | null
  /** "the month before" */
  compareText?: string
  dateAxis?: boolean
  stacked?: boolean
  average?: boolean
  links?: (string | null)[]
  /** What each category means: its colour is then fixed (out of stock red, in stock green …) */
  tones?: ('good' | 'warning' | 'bad' | 'muted')[]
}

/** Where a card sits on a grid board of 12 columns, and the view picked for a chart. */
export interface GridItem {
  key: string
  x: number
  y: number
  w: number
  h: number
  view?: ChartView
}

export interface BoardCard {
  key: string
  title: string
  description: string
  kind: IndicatorKind
  /** A chart's views, the first the one it starts with */
  views: ChartView[]
  /** A table that takes the height of two cards */
  wide: boolean
  link: { label: string; to: string } | null
  empty: string
  /** "2026-09", shown after the title */
  month?: string
  note?: string
  data: IndicatorData | null
  /** Set when this one card could not be calculated; the others still show. */
  failed: string | null
}

export interface Board {
  board: string
  cols: 2 | 3
  /** No saved layout: the module's default charts */
  isDefault: boolean
  cards: BoardCard[]
  /** Every card's place on the grid */
  items: GridItem[]
  catalogue: { key: string; title: string; description: string; kind: IndicatorKind; views: ChartView[]; size: { w: number; h: number }; onBoard: boolean }[]
  maxCards: number
}

/** The board API of one module home: "/sales/dashboard/board". */
/** `query()` is sent with every call (the home's Branch picker), so the charts that come back follow it. */
export function boardsApi(path: string, query: () => Record<string, string> = () => ({})) {
  return {
    get: () => api<Board>(path, { query: query() }),
    save: (cols: 2 | 3, cards: string[]) => api<Board>(path, { method: 'PUT', body: { cols, cards }, query: query() }),
    /** A grid board: every card's place and view. */
    saveGrid: (items: GridItem[]) => api<Board>(path, { method: 'PUT', body: { items }, query: query() }),
    reset: () => api<Board>(path, { method: 'DELETE', query: query() }),
  }
}
