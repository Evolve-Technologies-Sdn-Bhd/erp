import { api } from '@/api/http'
import type { ListQuery } from '@/api/list'

/**
 * I2 · Core › Inventory › Stock (CoreStock*.html): the WMS's stock, read only, from /api/v1/wms/stock/... (wms.view).
 * Core shows it in its own menu; it never changes stock.
 */
export type ChipGroup = 'draft' | 'pending' | 'released' | 'partial' | 'done' | 'cancelled'

export interface StockSource {
  asOf: string | null
  stale: boolean
  webUrl: string | null
}

interface Paged<T> {
  items: T[]
  total: number
  page: number
  pageSize: number
  statusCounts: { all: number } & Record<string, number>
  source: StockSource
}

export interface BranchStockRow {
  id: string
  itemCode: string
  name: string
  group: string
  byWarehouse: Record<string, number>
  total: number
  reserved: number
  free: number
  reorderLevel: string | null
  state: string
  stateLabel: string
  stateGroup: ChipGroup
}

export interface BranchStockAnswer extends Paged<BranchStockRow> {
  warehouses: { code: string; name: string }[]
  summary: { items: number; stockItems: number; units: number; reserved: number; belowReorder: number; lowest: { itemCode: string; total: number; reorderLevel: string | null } | null }
  totals: { byWarehouse: Record<string, number>; total: number; reserved: number; free: number }
  options: { warehouses: string[]; groups: string[] }
}

export interface StockMove {
  id: string
  date: string | null
  kind: 'IN' | 'OUT' | 'TRANSFER' | 'MOVE' | 'ADJUSTMENT'
  kindLabel: string
  kindGroup: ChipGroup
  reference: string
  itemCode: string
  itemName: string
  warehouse: string | null
  qtyIn: number | null
  qtyOut: number | null
  pending: boolean
  status: string
  note: string | null
}

export interface StockMovesAnswer extends Paged<StockMove> {
  options: { warehouses: string[]; items: { code: string; name: string }[] }
}

export interface StockTakeRow {
  id: string
  code: string
  date: string | null
  warehouse: string | null
  warehouseName: string | null
  where: string
  kind: string
  countedBy: string | null
  expected: number
  found: number | null
  difference: number | null
  statusKey: string
  statusLabel: string
  statusGroup: ChipGroup
}

export interface StockTakesAnswer extends Paged<StockTakeRow> {
  options: { warehouses: string[] }
}

export interface StockTakeSheet {
  id: number
  code: string
  date: string | null
  warehouse: string | null
  warehouseName: string | null
  location: string | null
  racks: string | null
  kind: string
  countedBy: string | null
  statusLabel: string
  statusGroup: ChipGroup
  items: { itemCode: string; name: string; racks: string; expected: number; found: number | null; difference: number | null }[]
  totals: { expected: number; found: number | null }
  missing: { epc: string | null; serial: string | null; itemCode: string; rack: string | null; adjustment: string | null }[]
  adjustments: string[]
  source: StockSource
}

export interface StockAdjustmentRow {
  id: number
  code: string
  date: string | null
  warehouse: string | null
  warehouseName: string | null
  items: string[]
  lineCount: number
  increase: number
  decrease: number
  reasons: { key: string; label: string; group: ChipGroup }[]
  stockTake: string | null
  stockTakeId: number | null
  by: string | null
  status: string
  statusLabel: string
  statusGroup: ChipGroup
  lines: { itemCode: string; itemName: string | null; type: 'INCREASE' | 'DECREASE'; quantity: number; reason: string; epc: string | null; serial: string | null; rack: string | null; note: string | null }[]
  kept: number
}

export interface StockAdjustmentsAnswer extends Paged<StockAdjustmentRow> {
  options: { warehouses: string[]; items: string[] }
}

/** Silent: each screen says so itself when the WMS cannot be reached. */
export const coreStockApi = {
  byBranch: (query: ListQuery) => api<BranchStockAnswer>('/wms/stock/by-branch', { query, silent: true }),
  transactions: (query: ListQuery) => api<StockMovesAnswer>('/wms/stock/transactions', { query, silent: true }),
  takes: (query: ListQuery) => api<StockTakesAnswer>('/wms/stock/takes', { query, silent: true }),
  take: (id: string | number) => api<StockTakeSheet>(`/wms/stock/takes/${id}`, { silent: true }),
  adjustments: (query: ListQuery) => api<StockAdjustmentsAnswer>('/wms/stock/adjustments', { query, silent: true }),
}

/** "Showing 1–5 of 5 items" for the list box. */
export function showingText(d: { total: number; page: number; pageSize: number } | null | undefined, noun: string): string {
  if (!d || !d.total) return ''
  const from = (d.page - 1) * d.pageSize + 1
  return `Showing ${from}–${Math.min(d.total, d.page * d.pageSize)} of ${d.total} ${noun}`
}
