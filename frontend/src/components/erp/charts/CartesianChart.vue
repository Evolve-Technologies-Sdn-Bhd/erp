<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { IndicatorUnit } from '@/api/boards'
import { barPath, fitLabels, fontFamily, mix, niceScale, observeSize, smoothPath, textWidth, truncate, useTween, type Ink, type TweenTarget } from './chartKit'
import { compact, fmtValue } from './format'
import type { Reading, SeriesDef } from './types'

/**
 * Columns, a line or an area over categories or months (MES CartesianChart). Values on the right, the average as a
 * dashed line with its own label, and the axis thinned to what fits. Hover, drag, or focus it and use the arrow keys.
 */
const props = withDefaults(
  defineProps<{
    type?: 'bar' | 'line' | 'area'
    categories: string[]
    series: SeriesDef[]
    hidden?: string[]
    stacked?: boolean
    average?: boolean
    dateAxis?: boolean
    unit: IndicatorUnit
    label?: string
    axisName?: string
    ink: Ink
    chartId: string
    /** A card too small for the headline, or several series: a tooltip reads out. */
    showTip?: boolean
  }>(),
  { type: 'bar', hidden: () => [], stacked: false, average: false, dateAxis: false, label: 'Chart', axisName: 'group', showTip: false },
)
const emit = defineEmits<{ hover: [reading: Reading | null] }>()

const TOP = 12
const AXIS = 22
const font = fontFamily()
const uid = computed(() => props.chartId.replace(/[^a-z0-9_-]/gi, ''))
const isBar = computed(() => props.type === 'bar')

// ── Size ──
const wrap = ref<HTMLElement>()
const W = ref(0)
const H = ref(0)
let stop = () => {}
onMounted(() => (stop = observeSize(wrap.value, ({ width, height }) => ((W.value = width), (H.value = height)))))
onBeforeUnmount(() => stop())
const plotH = computed(() => Math.max(0, H.value - AXIS))
const ready = computed(() => W.value > 60 && H.value > 70)

// ── The numbers, before any motion ──
const n = computed(() => props.categories.length)
const off = computed(() => new Set(props.hidden))
const indexed = computed(() => props.series.map((s, j) => ({ ...s, j })))
const mains = computed(() => indexed.value.filter((s) => !s.prev))
const shownMains = computed(() => mains.value.filter((s) => !off.value.has(s.key)))
const stackedOn = computed(() => props.stacked && mains.value.length > 1 && props.type !== 'line')
const num = (v: unknown) => Number(v) || 0

const totals = computed(() => {
  const out: number[] = new Array(n.value).fill(0)
  for (const s of shownMains.value) s.data.forEach((v, i) => (out[i] = (out[i] ?? 0) + num(v)))
  return out
})
const scale = computed(() => {
  let lo = 0
  let hi = 0
  let integer = true
  const rows = plotH.value && plotH.value < 110 ? 2 : plotH.value && plotH.value < 170 ? 3 : 4
  if (stackedOn.value) {
    for (let i = 0; i < n.value; i++) {
      let pos = 0
      let neg = 0
      for (const s of shownMains.value) {
        const v = num(s.data[i])
        if (v % 1) integer = false
        if (v >= 0) pos += v
        else neg += v
      }
      hi = Math.max(hi, pos)
      lo = Math.min(lo, neg)
    }
  } else {
    for (const s of props.series) {
      if (off.value.has(s.key)) continue
      for (const raw of s.data) {
        const v = num(raw)
        if (v % 1) integer = false
        hi = Math.max(hi, v)
        lo = Math.min(lo, v)
      }
    }
  }
  return niceScale(lo, hi, rows, integer)
})
/** The average of what each column adds up to; a line chart's, of its line. */
const mean = computed(() => {
  if (!props.average || n.value < 2) return null
  if (shownMains.value.length !== 1 && !stackedOn.value) return null
  return totals.value.reduce((t, v) => t + v, 0) / n.value
})

const target = computed<TweenTarget | null>(() => {
  const N = n.value
  // Wait for the size, so the first draw grows once rather than twice.
  if (!N || !ready.value) return null
  const cells: number[] = []
  const slot: number[] = []
  props.series.forEach((s) => {
    const hide = off.value.has(s.key)
    for (let i = 0; i < N; i++) {
      cells.push(hide ? 0 : num(s.data[i]))
      slot.push(i)
    }
  })
  return {
    sig: JSON.stringify([props.type, stackedOn.value, props.categories, props.series.map((s) => `${s.key}:${s.name}`)]),
    cells,
    slot,
    slots: N,
    scalars: [scale.value.lo, scale.value.hi, mean.value ?? 0],
  }
})
const tween = useTween(target)

// ── Geometry, from the moving numbers ──
const lo = computed(() => tween.value?.scalars[0] ?? 0)
const hi = computed(() => tween.value?.scalars[1] ?? 1)
const y = (v: number) => plotH.value - ((v - lo.value) / (hi.value - lo.value || 1)) * (plotH.value - TOP)
const val = (j: number, i: number) => tween.value?.cells[j * n.value + i] ?? 0
const zeroY = computed(() => Math.round(y(Math.max(lo.value, Math.min(0, hi.value)))) + 0.5)

const tickLabel = (v: number) => compact(v)
const avgText = computed(() => (mean.value === null ? '' : `Avg ${compact(mean.value)}`))
const pillW = computed(() => Math.ceil(textWidth(avgText.value, 10.5, 600) + 14))
const gutter = computed(() => {
  const widest = Math.max(...scale.value.ticks.map((t) => textWidth(tickLabel(t), 11)), 0)
  return Math.ceil(Math.max(widest + 12, mean.value !== null ? pillW.value + 6 : 0, 28))
})
const plotW = computed(() => Math.max(0, W.value - gutter.value))
const slotW = computed(() => plotW.value / Math.max(1, n.value))
const cx = (i: number) => (i + 0.5) * slotW.value

const ticks = computed(() =>
  scale.value.ticks
    .map((v) => ({ v, y: Math.round(y(v)) + 0.5, zero: v === 0, label: tickLabel(v) }))
    .filter((t) => t.y >= TOP - 6 && t.y <= plotH.value + 1),
)
const avgY = computed(() => (mean.value === null || !tween.value ? null : Math.round(y(tween.value.scalars[2] ?? 0)) + 0.5))
const tickOpacity = (ty: number) => (avgY.value === null ? 1 : Math.min(1, Math.max(0, (Math.abs(ty - avgY.value) - 11) / 6)))

// Colour: a gradient runs up the value scale for columns (the taller, the stronger), and along time for lines.
const gradients = computed(() =>
  props.series
    .filter((s) => s.stops.length > 1 && !off.value.has(s.key))
    .map((s) =>
      isBar.value
        ? { id: `${uid.value}-g${s.key}`, x1: 0, y1: TOP, x2: 0, y2: plotH.value, from: s.stops[0]!, to: s.stops[1]! }
        : { id: `${uid.value}-g${s.key}`, x1: 0, y1: 0, x2: plotW.value, y2: 0, from: s.stops[1]!, to: s.stops[0]! },
    ),
)
const paint = (s: SeriesDef) => (s.stops.length > 1 ? `url(#${uid.value}-g${s.key})` : s.stops[0]!)

const bars = computed(() => {
  if (!isBar.value || !tween.value) return []
  const vis = shownMains.value
  const k = vis.length
  if (!k) return []
  const out: { key: string; i: number; d: string; fill: string }[] = []
  const base = y(Math.max(lo.value, Math.min(0, hi.value)))
  if (stackedOn.value) {
    const bw = Math.max(1, Math.min(slotW.value * 0.6, 40))
    for (let i = 0; i < n.value; i++) {
      let pos = 0
      let neg = 0
      const parts = vis.map((s) => ({ s, v: val(s.j, i) }))
      const topPos = parts.map((p) => p.v > 0.0001).lastIndexOf(true)
      const topNeg = parts.map((p) => p.v < -0.0001).lastIndexOf(true)
      parts.forEach(({ s, v }, m) => {
        if (Math.abs(v) < 0.0001) return
        const from = v >= 0 ? pos : neg
        const to = from + v
        if (v >= 0) pos = to
        else neg = to
        const isTop = v >= 0 ? m === topPos : m === topNeg
        const y0 = y(from)
        let y1 = y(to)
        // a hairline of card between stacked parts
        if (!isTop && Math.abs(y1 - y0) > 3) y1 += v >= 0 ? 1.5 : -1.5
        out.push({ key: `${s.key}-${i}`, i, d: barPath(cx(i) - bw / 2, bw, y0, y1, isTop ? 4 : 0), fill: paint(s) })
      })
    }
    return out
  }
  const groupW = k === 1 ? Math.min(slotW.value * 0.6, 36) : Math.min(slotW.value * 0.8, k * 22)
  const gap = k > 1 ? Math.min(2, groupW / k / 4) : 0
  const bw = Math.max(1, (groupW - gap * (k - 1)) / k)
  for (let i = 0; i < n.value; i++) {
    vis.forEach((s, m) => {
      const x = cx(i) - groupW / 2 + m * (bw + gap)
      out.push({ key: `${s.key}-${i}`, i, d: barPath(x, bw, base, y(val(s.j, i)), bw >= 20 ? 5 : 4), fill: paint(s) })
    })
  }
  return out
})

// Lines and areas: stacked areas sit on the ones before them.
const layers = computed(() => {
  if (isBar.value || !tween.value) return []
  const N = n.value
  const acc: number[] = new Array(N).fill(0)
  return indexed.value
    .filter((s) => !off.value.has(s.key))
    .map((s) => {
      const stack = stackedOn.value && !s.prev
      const bottom = acc.slice()
      const top = Array.from({ length: N }, (_, i) => (stack ? acc[i]! + val(s.j, i) : val(s.j, i)))
      if (stack) top.forEach((v, i) => (acc[i] = v))
      return { s, top, bottom: stack ? bottom : null }
    })
})
const lines = computed(() =>
  layers.value.map(({ s, top }) => ({ key: s.key, prev: !!s.prev, stroke: s.prev ? s.stops[0]! : paint(s), d: smoothPath(top.map((v, i): [number, number] => [cx(i), y(v)])) })),
)
const areas = computed(() => {
  if (props.type !== 'area') return []
  const base = y(Math.max(lo.value, Math.min(0, hi.value)))
  return layers.value
    .filter(({ s }) => !s.prev)
    .map(({ s, top, bottom }) => {
      const pts = top.map((v, i): [number, number] => [cx(i), y(v)])
      if (pts.length < 2) return { key: s.key, d: '', fill: paint(s) }
      const under = bottom
        ? smoothPath(bottom.map((v, i): [number, number] => [cx(i), y(v)]).reverse()).replace(/^M/, 'L')
        : `L${cx(n.value - 1).toFixed(2)} ${base.toFixed(2)}L${cx(0).toFixed(2)} ${base.toFixed(2)}`
      return { key: s.key, d: `${smoothPath(pts)}${under}Z`, fill: paint(s) }
    })
})
/** A point's own colour, read off its line's gradient where it sits. */
const colorAt = (s: SeriesDef, x: number) => (s.stops.length > 1 ? mix(s.stops[1]!, s.stops[0]!, plotW.value ? Math.min(1, x / plotW.value) : 1) : s.stops[0]!)
const lonePoints = computed(() => (n.value === 1 ? layers.value.map(({ s, top }) => ({ key: s.key, x: cx(0), y: y(top[0] ?? 0), fill: colorAt(s, cx(0)) })) : []))

// ── The axis ──
const axisLabels = computed(() => {
  const N = n.value
  if (!N || !plotW.value) return []
  const cats = props.categories.map(String)
  if (!props.dateAxis && slotW.value >= 44) {
    return cats.map((c, i) => {
      const text = truncate(c, slotW.value - 8, 11)
      const w = textWidth(text, 11)
      return { i, text, left: Math.min(Math.max(cx(i) - w / 2, 0), plotW.value - w) }
    })
  }
  const texts = cats.map((c) => (props.dateAxis ? c : truncate(c, 96, 11)))
  return fitLabels(texts.map((t, i) => ({ x: cx(i), w: textWidth(t, 11) })), plotW.value).map(({ i, left }) => ({ i, left, text: texts[i]! }))
})

// ── Pointer and keys ──
const active = ref<number | null>(null)
const at = (e: PointerEvent) => {
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
  return Math.min(n.value - 1, Math.max(0, Math.floor(((e.clientX - rect.left) / Math.max(1, rect.width)) * n.value)))
}
function onDown(e: PointerEvent) {
  if (e.pointerType !== 'mouse') (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId)
  active.value = at(e)
}
function onMove(e: PointerEvent) {
  if (e.pointerType === 'mouse' || e.buttons) active.value = at(e)
}
function onUp(e: PointerEvent) {
  if (e.pointerType !== 'mouse') active.value = null
}
function onLeave(e: PointerEvent) {
  if (e.pointerType === 'mouse') active.value = null
}
function onFocus(e: FocusEvent) {
  if ((e.currentTarget as HTMLElement).matches(':focus-visible') && n.value) active.value ??= n.value - 1
}
function onKey(e: KeyboardEvent) {
  const last = n.value - 1
  if (e.key === 'Escape' && active.value !== null) {
    e.preventDefault()
    active.value = null
    return
  }
  const from = active.value ?? last + 1
  const page = Math.min(7, n.value)
  const moves: Record<string, number> = {
    ArrowLeft: from - 1,
    ArrowDown: from - 1,
    ArrowRight: active.value === null ? last : from + 1,
    ArrowUp: active.value === null ? last : from + 1,
    PageDown: from - page,
    PageUp: from + page,
    Home: 0,
    End: last,
  }
  const next = moves[e.key]
  if (next === undefined || last < 0) return
  e.preventDefault()
  active.value = Math.min(last, Math.max(0, next))
}
watch(
  () => props.categories,
  () => (active.value = null),
)

const fmt = (v: unknown) => fmtValue(Math.round(num(v) * 100) / 100, props.unit)
const dots = computed(() => {
  const i = active.value
  if (i === null) return []
  return layers.value.map(({ s, top }) => ({ key: s.key, x: cx(i), y: y(top[i] ?? 0), fill: colorAt(s, cx(i)) }))
})

/** What the pointer is on, for the headline (and the tooltip). */
const reading = computed<Reading | null>(() => {
  const i = active.value
  if (i === null || i >= n.value) return null
  const prev = props.series.find((s) => s.prev && !off.value.has(s.key))
  return {
    index: i,
    label: String(props.categories[i]),
    value: Math.round((totals.value[i] ?? 0) * 100) / 100,
    prev: prev ? num(prev.data[i]) : null,
    prevLabel: prev?.labels?.[i] ?? null,
    mean: mean.value,
    rows: props.series
      .filter((s) => !off.value.has(s.key))
      .map((s) => ({ key: s.key, name: s.prev ? (s.labels?.[i] ?? s.name) : s.name, color: s.stops[0]!, value: fmt(s.data[i]) })),
  }
})
watch(reading, (r) => emit('hover', r))

const tip = computed(() => {
  const r = reading.value
  if (!r || !props.showTip) return null
  const x = cx(r.index)
  const right = x > plotW.value * 0.58
  return {
    head: r.label,
    rows: r.rows,
    foot: stackedOn.value && r.rows.length > 1 ? fmt(r.value) : '',
    style: right ? { left: `${x - 14}px`, transform: 'translateX(-100%)' } : { left: `${x + 14}px` },
  }
})

const valueText = computed(() => {
  const i = active.value ?? n.value - 1
  if (i < 0) return 'No data'
  return `${props.categories[i]}: ${fmt(totals.value[i])}`
})
const summary = computed(() => {
  const t = totals.value
  if (!t.length) return `${props.label}: no data`
  let hiI = 0
  let loI = 0
  t.forEach((v, i) => {
    if (v > t[hiI]!) hiI = i
    if (v < t[loI]!) loI = i
  })
  const avg = mean.value !== null ? ` Average ${fmt(mean.value)}.` : ''
  return `${props.label}.${avg} Highest ${props.categories[hiI]}, ${fmt(t[hiI])}. Lowest ${props.categories[loI]}, ${fmt(t[loI])}.`
})
</script>

<template>
  <div ref="wrap" class="relative h-full w-full">
    <svg v-if="ready" :data-chart="chartId" xmlns="http://www.w3.org/2000/svg" :width="W" :height="H" :viewBox="`0 0 ${W} ${H}`" :font-family="font" class="block" role="img" :aria-label="summary">
      <defs>
        <linearGradient v-for="g in gradients" :id="g.id" :key="g.id" gradientUnits="userSpaceOnUse" :x1="g.x1" :y1="g.y1" :x2="g.x2" :y2="g.y2">
          <stop offset="0" :stop-color="g.from" />
          <stop offset="1" :stop-color="g.to" />
        </linearGradient>
        <template v-if="!isBar">
          <linearGradient :id="`${uid}-fade`" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#fff" :stop-opacity="stackedOn ? 0.62 : 0.3" />
            <stop offset="1" stop-color="#fff" :stop-opacity="stackedOn ? 0.22 : 0" />
          </linearGradient>
          <mask :id="`${uid}-mask`" maskUnits="userSpaceOnUse" x="0" y="0" :width="plotW" :height="plotH">
            <rect x="0" :y="TOP" :width="plotW" :height="Math.max(0, plotH - TOP)" :fill="`url(#${uid}-fade)`" />
          </mask>
        </template>
      </defs>

      <!-- Gridlines; zero is the baseline, drawn last -->
      <line v-for="t in ticks" v-show="!t.zero" :key="`g${t.v}`" x1="0" :x2="plotW" :y1="t.y" :y2="t.y" :stroke="ink.grid" stroke-dasharray="3 4" />

      <rect v-if="isBar && active !== null" :x="active * slotW + 2" :y="TOP - 6" :width="Math.max(0, slotW - 4)" :height="plotH - TOP + 6" rx="6" :fill="ink.band" />

      <g v-if="isBar">
        <path v-for="b in bars" :key="b.key" :d="b.d" :fill="b.fill" class="mark" :opacity="active !== null && b.i !== active ? 0.35 : 1" />
      </g>
      <g v-else>
        <path v-for="a in areas" :key="`a${a.key}`" :d="a.d" :fill="a.fill" :mask="`url(#${uid}-mask)`" />
        <path
          v-for="l in lines"
          :key="`l${l.key}`"
          :d="l.d"
          fill="none"
          :stroke="l.stroke"
          :stroke-width="l.prev ? 1.5 : 2.25"
          :stroke-dasharray="l.prev ? '4 4' : undefined"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
        <circle v-for="p in lonePoints" :key="`p${p.key}`" :cx="p.x" :cy="p.y" r="3.5" :fill="p.fill" />
      </g>

      <line x1="0" :x2="plotW" :y1="zeroY" :y2="zeroY" :stroke="ink.base" />

      <!-- The average: a dashed line in ink, labelled in the value column -->
      <template v-if="avgY !== null">
        <line x1="0" :x2="plotW" :y1="avgY" :y2="avgY" :stroke="ink.surface" stroke-width="3.5" opacity="0.85" />
        <line x1="0" :x2="plotW" :y1="avgY" :y2="avgY" :stroke="ink.strong" stroke-width="1.25" stroke-dasharray="5 4" />
      </template>

      <g v-if="!isBar && active !== null">
        <line :x1="cx(active)" :x2="cx(active)" :y1="TOP - 4" :y2="plotH" :stroke="ink.cursor" stroke-dasharray="3 3" />
        <circle v-for="d in dots" :key="d.key" :cx="d.x" :cy="d.y" r="4.5" :fill="d.fill" :stroke="ink.surface" stroke-width="2" />
      </g>

      <!-- Values, on the right; a label makes way for the average beside it -->
      <text v-for="t in ticks" :key="`t${t.v}`" :x="plotW + 8" :y="t.y" dy="0.32em" font-size="11" :fill="ink.muted" :opacity="tickOpacity(t.y)" class="mark">{{ t.label }}</text>
      <g v-if="avgY !== null">
        <rect :x="plotW + 4" :y="avgY - 9" :width="pillW" height="18" rx="9" :fill="ink.strong" />
        <text :x="plotW + 4 + pillW / 2" :y="avgY" dy="0.34em" text-anchor="middle" font-size="10.5" font-weight="600" :fill="ink.onStrong">{{ avgText }}</text>
      </g>

      <text
        v-for="a in axisLabels"
        :key="`x${a.i}`"
        :x="a.left"
        :y="plotH + 16"
        font-size="11"
        :fill="active === a.i ? ink.text : ink.muted"
        :font-weight="active === a.i ? 600 : 400"
      >
        {{ a.text }}
      </text>
    </svg>

    <!-- The scrubber lies over the plot. Vertical swipes still scroll the page. -->
    <div
      v-if="ready"
      class="ch-scrubber absolute top-0 left-0"
      :style="{ width: `${plotW}px`, height: `${H}px` }"
      role="slider"
      tabindex="0"
      :aria-label="`${label}, explore by ${axisName}`"
      aria-orientation="horizontal"
      :aria-valuemin="1"
      :aria-valuemax="Math.max(1, n)"
      :aria-valuenow="(active ?? n - 1) + 1"
      :aria-valuetext="valueText"
      @pointerdown="onDown"
      @pointermove="onMove"
      @pointerup="onUp"
      @pointercancel="active = null"
      @pointerleave="onLeave"
      @keydown="onKey"
      @blur="active = null"
      @focus="onFocus"
    />

    <div v-if="tip" class="ch-tip pointer-events-none absolute top-1 z-10" :style="tip.style">
      <div class="ch-tip-head">{{ tip.head }}</div>
      <div v-for="row in tip.rows" :key="row.key" class="ch-tip-row">
        <span class="ch-tip-bar" :style="{ background: row.color }" />
        <span class="ch-tip-val">{{ row.value }}</span>
        <span class="ch-tip-lab">{{ row.name }}</span>
      </div>
      <div v-if="tip.foot" class="ch-tip-foot">
        <span>{{ tip.foot }}</span><span class="ch-tip-lab">in all</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.mark {
  transition: opacity 0.18s ease;
}
.ch-scrubber {
  touch-action: pan-y;
  cursor: crosshair;
  border-radius: 0.5rem;
}
@media (prefers-reduced-motion: reduce) {
  .mark {
    transition: none;
  }
}
</style>
