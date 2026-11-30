import type { IndicatorUnit } from '@/api/boards'

/**
 * How chart values read. The numbers come from the server as strings; a chart turns them into numbers only to draw
 * them and to say them back, never to work out a total that is shown as the truth.
 */

/** 1,240 → 1.2K, for axis labels. */
export function compact(v: number): string {
  const n = Number(v) || 0
  const a = Math.abs(n)
  const trim = (x: number) => String(Math.round(x * 10) / 10)
  if (a >= 1e6) return `${trim(n / 1e6)}M`
  if (a >= 1e4) return `${Math.round(n / 1e3)}K`
  if (a >= 1e3) return `${trim(n / 1e3)}K`
  return a < 10 && n % 1 ? trim(n) : String(Math.round(n))
}

const money = new Intl.NumberFormat('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const count = new Intl.NumberFormat('en-MY', { maximumFractionDigits: 0 })
const qty = new Intl.NumberFormat('en-MY', { maximumFractionDigits: 4 })

/** "RM 45,949.10", "14", "230.5". */
export function fmtValue(v: number | string | null | undefined, unit: IndicatorUnit): string {
  if (v === null || v === undefined || v === '') return '—'
  const n = Number(v)
  if (!Number.isFinite(n)) return '—'
  if (unit === 'money') return `RM ${money.format(n)}`
  return (unit === 'count' ? count : qty).format(n)
}

/** The figure without its currency, for big headlines where "RM" sits apart. */
export function fmtBare(v: number | string, unit: IndicatorUnit): string {
  return fmtValue(v, unit).replace(/^RM /, '')
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** "2026-09" → "Sep", or "Sep 2026" with the year. Anything else is returned as it is. */
export function monthLabel(v: string, withYear = false): string {
  const m = /^(\d{4})-(\d{2})$/.exec(v)
  if (!m) return v
  const name = MONTHS[Number(m[2]) - 1] ?? v
  return withYear ? `${name} ${m[1]}` : name
}

/** The change against the period before, and whether that is good news by the measure's direction. */
export interface Change {
  dir: 'up' | 'down' | 'flat'
  tone: 'good' | 'bad' | 'neutral'
  text: string
}
export function changeOf(total: string | number, previous: string | number | null | undefined, better?: 'up' | 'down'): Change | null {
  if (previous === null || previous === undefined) return null
  const now = Number(total)
  const before = Number(previous)
  const diff = Math.round((now - before) * 100) / 100
  const dir = diff > 0 ? 'up' : diff < 0 ? 'down' : 'flat'
  const tone = dir === 'flat' || !better ? 'neutral' : dir === better ? 'good' : 'bad'
  let text: string
  if (dir === 'flat') text = 'No change'
  else if (!before) text = 'New'
  else text = `${Math.abs(Math.round((diff / before) * 1000) / 10).toLocaleString('en-MY')}%`
  return { dir, tone, text }
}
