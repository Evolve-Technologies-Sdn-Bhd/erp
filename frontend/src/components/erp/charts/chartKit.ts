import { onBeforeUnmount, shallowRef, watch, type Ref } from 'vue'

/**
 * What the dashboard charts are drawn with (ported from the Zora MES design, utils/chartKit.js): their colours, the
 * scale, the curves, label fitting and a small tween. The charts are plain SVG with every colour written on the
 * element, so a chart can be saved as an image as it is. Drawing only: the numbers shown come from the server.
 */

/**
 * How unhurried the charts are: every entrance and change of numbers takes this many times its base duration. What
 * answers the pointer (a hover, a tooltip) stays quick.
 */
export const PACE = 1.6

// ── Colours ──

/** The validated categorical order, for several series or parts (the same in reports). */
const PALETTE = {
  light: ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'],
  dark: ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#0ca30c', '#9085e9', '#e66767'],
}

let probe: CanvasRenderingContext2D | null | undefined
function toHex(color: string, fallback: string): string {
  if (/^#[0-9a-f]{6}$/i.test(color)) return color.toLowerCase()
  if (/^#[0-9a-f]{3}$/i.test(color)) return `#${[...color.slice(1)].map((c) => c + c).join('')}`.toLowerCase()
  try {
    probe ??= document.createElement('canvas').getContext('2d')
    if (!probe) return fallback
    probe.fillStyle = '#000000'
    probe.fillStyle = color
    const out = String(probe.fillStyle)
    if (/^#[0-9a-f]{6}$/i.test(out)) return out
    const m = out.match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/)
    if (m) return `#${m.slice(1, 4).map((v) => Number(v).toString(16).padStart(2, '0')).join('')}`
  } catch {
    /* no canvas */
  }
  return fallback
}

/** The open module's colour (purple in Sales), read from the theme, as a hex the SVG can keep. */
export function moduleColor(el?: Element | null): string {
  if (typeof document === 'undefined') return '#2a78d6'
  const from = el ?? document.querySelector('[data-module]') ?? document.documentElement
  return toHex(getComputedStyle(from).getPropertyValue('--mod-primary').trim(), '#2a78d6')
}

// Mixing in OKLab keeps a gradient's middle bright rather than muddy.
type Lab = [number, number, number]
const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const gam = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)
function oklab(hex: string): Lab {
  const [r, g, b] = [1, 3, 5].map((i) => lin(parseInt(hex.slice(i, i + 2), 16) / 255)) as Lab
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]
}
function fromOklab([L, A, B]: Lab): string {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3
  const rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
  return `#${rgb.map((v) => Math.round(Math.min(1, Math.max(0, gam(v))) * 255).toString(16).padStart(2, '0')).join('')}`
}
export function mix(a: string, b: string, t: number): string {
  const A = oklab(a)
  const B = oklab(b)
  return fromOklab(A.map((v, i) => v + (B[i]! - v) * t) as Lab)
}

/** One series in the module's colour: its stops (strong end first), a soft gradient towards a lighter shade. */
export function themeStops(base: string, dark: boolean): string[] {
  return [base, mix(base, dark ? '#18181b' : '#ffffff', 0.45)]
}

/** A colour per series or part: the categorical order. */
export function categorical(n: number, dark: boolean): string[] {
  const p = PALETTE[dark ? 'dark' : 'light']
  return Array.from({ length: n }, (_, i) => p[i % p.length]!)
}

/** Colours with a meaning, for parts of a whole: good news green, attention amber, bad news red, the rest grey. */
export const TONE_COLOR = {
  light: { good: '#1baf7a', warning: '#eda100', bad: '#e34948', muted: '#a1a1aa' },
  dark: { good: '#199e70', warning: '#c98500', bad: '#e66767', muted: '#63636b' },
} as const

/** "Other" (what is past the top few) is always grey, so it never reads as a group. */
export const OTHER = 'Other'

/** Neutral ink for the parts of a chart that are not data. */
export interface Ink {
  text: string
  soft: string
  muted: string
  grid: string
  base: string
  surface: string
  prev: string
  band: string
  track: string
  strong: string
  onStrong: string
  other: string
  cursor: string
}
export const inkOf = (dark: boolean): Ink =>
  dark
    ? { text: '#f4f4f5', soft: '#d4d4d8', muted: '#8b8b93', grid: '#2a2a30', base: '#3f3f46', surface: '#1c1c21', prev: '#63636b', band: 'rgba(255,255,255,0.05)', track: 'rgba(255,255,255,0.06)', strong: '#fafafa', onStrong: '#18181b', other: '#52525b', cursor: '#a1a1aa' }
    : { text: '#18181b', soft: '#3f3f46', muted: '#8f8f98', grid: '#ececef', base: '#d4d4d8', surface: '#ffffff', prev: '#b4b4bc', band: 'rgba(24,24,27,0.045)', track: '#f4f4f5', strong: '#18181b', onStrong: '#ffffff', other: '#c4c4cc', cursor: '#71717a' }

// ── Text ──
let measureCtx: CanvasRenderingContext2D | null | undefined
let family: string | undefined
export const fontFamily = (): string => (family ??= (typeof document !== 'undefined' && getComputedStyle(document.body).fontFamily) || 'system-ui, sans-serif')
export function textWidth(text: string | number, size = 11, weight = 400): number {
  try {
    measureCtx ??= document.createElement('canvas').getContext('2d')
    if (!measureCtx) throw new Error('no canvas')
    measureCtx.font = `${weight} ${size}px ${fontFamily()}`
    return measureCtx.measureText(String(text)).width
  } catch {
    return String(text).length * size * 0.56
  }
}
export function truncate(text: string | number, max: number, size = 11, weight = 400): string {
  const s = String(text)
  if (textWidth(s, size, weight) <= max) return s
  let lo = 0
  let hi = s.length
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (textWidth(`${s.slice(0, mid).trimEnd()}…`, size, weight) <= max) lo = mid
    else hi = mid - 1
  }
  return lo ? `${s.slice(0, lo).trimEnd()}…` : ''
}

// ── Scale ──
/**
 * Clean gridlines: the smallest step of 1, 2, 2.5, 3 or 5 (times a power of ten) that covers the data in `rows` rows
 * or fewer. Counts never get a fractional step.
 */
const tidy = (x: number) => Math.round(x * 1e9) / 1e9
export function niceScale(lo: number, hi: number, rows = 4, integer = false): { lo: number; hi: number; ticks: number[] } {
  lo = Math.min(0, lo)
  hi = Math.max(0, hi)
  if (hi - lo < 1e-9) hi = lo + (integer ? rows : 1)
  const magnitude = 10 ** Math.floor(Math.log10((hi - lo) / rows))
  for (const f of [1, 2, 2.5, 3, 5, 10, 20, 25, 50]) {
    const step = f * magnitude
    if (integer && step < 1) continue
    const a = Math.floor(tidy(lo / step))
    const b = Math.ceil(tidy(hi / step))
    if (b - a <= rows) return { lo: tidy(a * step), hi: tidy(b * step), ticks: Array.from({ length: b - a + 1 }, (_, k) => tidy((a + k) * step)) }
  }
  return { lo, hi, ticks: [lo, hi] }
}

// ── Shapes ──
const f2 = (v: number) => v.toFixed(2)
/** A column with a softly rounded data end and a square base; it rounds the bottom when the value is below zero. */
export function barPath(x: number, w: number, base: number, end: number, r = 4): string {
  const h = Math.abs(base - end)
  if (w <= 0 || h < 0.05) return ''
  r = Math.max(0, Math.min(r, w / 2, h))
  if (!r) return `M${f2(x)} ${f2(base)}V${f2(end)}H${f2(x + w)}V${f2(base)}Z`
  if (end < base) return `M${f2(x)} ${f2(base)}V${f2(end + r)}A${f2(r)} ${f2(r)} 0 0 1 ${f2(x + r)} ${f2(end)}H${f2(x + w - r)}A${f2(r)} ${f2(r)} 0 0 1 ${f2(x + w)} ${f2(end + r)}V${f2(base)}Z`
  return `M${f2(x)} ${f2(base)}V${f2(end - r)}A${f2(r)} ${f2(r)} 0 0 0 ${f2(x + r)} ${f2(end)}H${f2(x + w - r)}A${f2(r)} ${f2(r)} 0 0 0 ${f2(x + w)} ${f2(end - r)}V${f2(base)}Z`
}
/** The same, lying down: rounded at the right (data) end. */
export function hbarPath(x: number, y: number, len: number, h: number, r = 4): string {
  if (len < 0.05 || h <= 0) return ''
  r = Math.max(0, Math.min(r, h / 2, len))
  return `M${f2(x)} ${f2(y)}H${f2(x + len - r)}A${f2(r)} ${f2(r)} 0 0 1 ${f2(x + len)} ${f2(y + r)}V${f2(y + h - r)}A${f2(r)} ${f2(r)} 0 0 1 ${f2(x + len - r)} ${f2(y + h)}H${f2(x)}Z`
}

/** A smooth line that never overshoots its points (monotone cubic), so a dip to zero does not draw below zero. */
export function smoothPath(pts: [number, number][]): string {
  const n = pts.length
  if (!n) return ''
  const p = (i: number) => pts[i]!
  if (n === 1) return `M${f2(p(0)[0])} ${f2(p(0)[1])}`
  if (n === 2) return `M${f2(p(0)[0])} ${f2(p(0)[1])}L${f2(p(1)[0])} ${f2(p(1)[1])}`
  const h: number[] = []
  const s: number[] = []
  for (let i = 0; i < n - 1; i++) {
    h[i] = p(i + 1)[0] - p(i)[0]
    s[i] = h[i] ? (p(i + 1)[1] - p(i)[1]) / h[i]! : 0
  }
  const sign = (x: number) => (x < 0 ? -1 : 1)
  const t: number[] = new Array(n).fill(0)
  for (let i = 1; i < n - 1; i++) {
    const q = (s[i - 1]! * h[i]! + s[i]! * h[i - 1]!) / (h[i - 1]! + h[i]! || 1)
    t[i] = (sign(s[i - 1]!) + sign(s[i]!)) * Math.min(Math.abs(s[i - 1]!), Math.abs(s[i]!), 0.5 * Math.abs(q)) || 0
  }
  t[0] = (3 * s[0]! - t[1]!) / 2
  t[n - 1] = (3 * s[n - 2]! - t[n - 2]!) / 2
  let d = `M${f2(p(0)[0])} ${f2(p(0)[1])}`
  for (let i = 0; i < n - 1; i++) {
    const dx = h[i]! / 3
    d += `C${f2(p(i)[0] + dx)} ${f2(p(i)[1] + dx * t[i]!)} ${f2(p(i + 1)[0] - dx)} ${f2(p(i + 1)[1] - dx * t[i + 1]!)} ${f2(p(i + 1)[0])} ${f2(p(i + 1)[1])}`
  }
  return d
}

// ── Ring segments (after the uiarc donut) ──
/**
 * An annular sector between two turns of the ring (0 at the top, clockwise), with rounded corners. Its sides run
 * parallel to the radius at a fixed distance, so the gap between neighbours is the same from the inner edge to the
 * outer one. A thin sector narrows to a wedge and then to nothing, so a closing segment never pops.
 */
export const TAU = Math.PI * 2
const n2 = (v: number) => String(Math.round(v * 100) / 100)
export function sector(c: number, R: number, r: number, t0: number, t1: number, gap: number, corner: number): string {
  const turns = t1 - t0
  if (turns <= 1e-6) return ''
  const at = (radius: number, angle: number) => `${n2(c + radius * Math.cos(angle))} ${n2(c + radius * Math.sin(angle))}`
  const up = -Math.PI / 2
  const down = Math.PI / 2
  if (turns >= 1 - 1e-6) return `M${at(R, up)}A${n2(R)} ${n2(R)} 0 1 1 ${at(R, down)}A${n2(R)} ${n2(R)} 0 1 1 ${at(R, up)}ZM${at(r, up)}A${n2(r)} ${n2(r)} 0 1 0 ${at(r, down)}A${n2(r)} ${n2(r)} 0 1 0 ${at(r, up)}Z`
  const p = Math.min(gap / 2, ((1 - turns) * TAU * R) / 2)
  const a0 = t0 * TAU + up
  const a1 = t1 * TAU + up
  const s = Math.sin(Math.min((a1 - a0) / 2, Math.PI / 2))
  if (s * R <= p + 1e-6) return ''
  const side = (t: number, angle: number, sgn: number) => `${n2(c + t * Math.cos(angle) - sgn * p * Math.sin(angle))} ${n2(c + t * Math.sin(angle) + sgn * p * Math.cos(angle))}`
  const band = (R - r) / 2
  const ro = Math.max(0, Math.min(corner, band, s >= 0.9999 ? Infinity : (s * R - p) / (1 + s)))
  const dO = Math.asin(Math.min(1, (p + ro) / (R - ro)))
  const tO = Math.sqrt(Math.max(0, (R - ro) ** 2 - (p + ro) ** 2))
  const bigO = a1 - a0 - 2 * dO > Math.PI ? 1 : 0
  let d = `M${side(tO, a0, 1)}`
  if (ro > 0.01) d += `A${n2(ro)} ${n2(ro)} 0 0 1 ${at(R, a0 + dO)}`
  d += `A${n2(R)} ${n2(R)} 0 ${bigO} 1 ${at(R, a1 - dO)}`
  if (ro > 0.01) d += `A${n2(ro)} ${n2(ro)} 0 0 1 ${side(tO, a1, -1)}`
  if (s * r > p + 1e-6 || s >= 0.9999) {
    const ri = Math.max(0, Math.min(corner, band, s >= 0.9999 ? Infinity : (s * r - p) / (1 - s)))
    const dI = Math.asin(Math.min(1, (p + ri) / (r + ri)))
    const tI = Math.sqrt(Math.max(0, (r + ri) ** 2 - (p + ri) ** 2))
    const bigI = a1 - a0 - 2 * dI > Math.PI ? 1 : 0
    d += `L${side(tI, a1, -1)}`
    if (ri > 0.01) d += `A${n2(ri)} ${n2(ri)} 0 0 1 ${at(r, a1 - dI)}`
    d += `A${n2(r)} ${n2(r)} 0 ${bigI} 0 ${at(r, a0 + dI)}`
    if (ri > 0.01) d += `A${n2(ri)} ${n2(ri)} 0 0 1 ${side(tI, a0, 1)}`
  } else d += `L${at(p / s, (a0 + a1) / 2)}`
  return `${d}Z`
}
/** Half the width of a sector's outer edge once the gap is cut; below a couple of pixels a segment fades. */
export function breadth(R: number, t0: number, t1: number, gap: number): number {
  const turns = t1 - t0
  if (turns >= 1 - 1e-6) return Infinity
  return Math.sin(Math.min(turns * Math.PI, Math.PI / 2)) * R - Math.min(gap / 2, ((1 - turns) * TAU * R) / 2)
}

// ── A spring that keeps its speed when given a new target ──
export interface SpringCfg {
  k: number
  c: number
  rest: number
}
export const springOf = (visualDuration: number, bounce = 0, rest = 0.0005): SpringCfg => {
  const root = (2 * Math.PI) / (visualDuration * 1.2)
  return { k: root * root, c: 2 * (1 - bounce) * root, rest }
}
export class Spring {
  x: number
  v = 0
  to: number
  cfg: SpringCfg = springOf(0.5)
  wait = 0
  constructor(x = 0) {
    this.x = x
    this.to = x
  }
  set(to: number, cfg: SpringCfg, delay = 0): void {
    this.to = to
    this.cfg = cfg
    this.wait = delay
  }
  jump(x: number): void {
    this.x = this.to = x
    this.v = 0
    this.wait = 0
  }
  get moving(): boolean {
    return this.wait > 0 || Math.abs(this.x - this.to) > this.cfg.rest || Math.abs(this.v) > this.cfg.rest * 2
  }
  /** dt in seconds; false once it has come to rest. */
  step(dt: number): boolean {
    if (this.wait > 0) {
      this.wait -= dt
      if (this.wait > 0) return true
      dt = -this.wait
      this.wait = 0
    }
    const { k, c } = this.cfg
    for (let t = dt; t > 1e-9; t -= 1 / 240) {
      const h = Math.min(t, 1 / 240)
      this.v += (-k * (this.x - this.to) - c * this.v) * h
      this.x += this.v * h
    }
    if (!this.moving) {
      this.x = this.to
      this.v = 0
      return false
    }
    return true
  }
}

// ── Axis labels that fit ──
/**
 * Every label, else every second, third and so on, counted back from the newest so the latest always shows and the
 * spacing stays even. Each item is its centre and width; returns the indexes to show and where each sits.
 */
export function fitLabels(items: { x: number; w: number }[], width: number, gap = 10): { i: number; left: number }[] {
  const n = items.length
  const place = (i: number) => Math.min(Math.max(items[i]!.x - items[i]!.w / 2, 0), Math.max(0, width - items[i]!.w))
  for (let stride = 1; stride <= Math.max(1, n); stride++) {
    const picked: number[] = []
    for (let i = n - 1; i >= 0; i -= stride) picked.push(i)
    const ok = picked.every((i, k) => k === 0 || place(i) + items[i]!.w + gap <= place(picked[k - 1]!))
    if (ok || stride >= n) return picked.map((i) => ({ i, left: place(i) }))
  }
  return []
}

// ── A small tween ──
/**
 * `target` gives { sig, scalars, cells, slot, slots }. Scalars (the scale, the average) always glide to their new
 * value. Cells (the data) glide too when the shape is the same; a new shape grows from zero, each slot a beat after
 * the one before. Reduced motion jumps straight to the end.
 */
export interface TweenTarget {
  sig: string
  scalars: number[]
  cells: number[]
  slot?: number[]
  slots?: number
}
const easeOut = (p: number) => 1 - (1 - p) ** 3
const settle = (p: number) => {
  const c1 = 0.9
  return 1 + (c1 + 1) * (p - 1) ** 3 + c1 * (p - 1) ** 2
}
export const reducedMotion = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
export function useTween(target: Ref<TweenTarget | null>, { duration = 620 * PACE, stagger = 0.45 } = {}) {
  const out = shallowRef<TweenTarget | null>(null)
  let raf = 0
  let sig: string | null = null
  watch(
    target,
    (t) => {
      cancelAnimationFrame(raf)
      if (!t) {
        out.value = null
        sig = null
        return
      }
      const prev = out.value
      const same = !!prev && t.sig === sig && prev.cells.length === t.cells.length
      sig = t.sig
      if (reducedMotion() || typeof requestAnimationFrame !== 'function') {
        out.value = t
        return
      }
      const fromS = prev && prev.scalars.length === t.scalars.length ? prev.scalars : t.scalars
      const fromC = same && prev ? prev.cells : t.cells.map(() => 0)
      const slots = Math.max(1, t.slots ?? 1)
      const lag = same ? 0 : stagger
      const start = performance.now()
      const frame = (now: number) => {
        const e = (now - start) / duration
        const pS = easeOut(Math.min(1, e))
        const scalars = t.scalars.map((v, i) => fromS[i]! + (v - fromS[i]!) * pS)
        const cells = t.cells.map((v, k) => {
          const p = Math.min(1, Math.max(0, e - (lag * (t.slot?.[k] ?? 0)) / slots))
          return fromC[k]! + (v - fromC[k]!) * (same ? easeOut(p) : settle(p))
        })
        if (e >= 1 + lag) {
          out.value = t
          return
        }
        out.value = { ...t, scalars, cells }
        raf = requestAnimationFrame(frame)
      }
      out.value = { ...t, scalars: fromS, cells: fromC }
      raf = requestAnimationFrame(frame)
    },
    { immediate: true },
  )
  onBeforeUnmount(() => cancelAnimationFrame(raf))
  return out
}

/** The size of an element, kept up to date. */
export function observeSize(el: Element | null | undefined, cb: (size: { width: number; height: number }) => void): () => void {
  if (!el) return () => {}
  if (typeof ResizeObserver === 'undefined') {
    cb({ width: el.clientWidth || 600, height: el.clientHeight || 300 })
    return () => {}
  }
  const ro = new ResizeObserver(([e]) => {
    if (e) cb({ width: Math.floor(e.contentRect.width), height: Math.floor(e.contentRect.height) })
  })
  ro.observe(el)
  return () => ro.disconnect()
}
