<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { IndicatorUnit } from '@/api/boards'
import { PACE, fontFamily, hbarPath, observeSize, textWidth, truncate, useTween, type Ink, type TweenTarget } from './chartKit'
import { compact, fmtValue } from './format'
import type { Reading, SeriesDef } from './types'

/**
 * Horizontal bars as a ranked list (MES BarList): the name, the bar on a faint track, and the value at the end. A long
 * list scrolls. A row with a page opens it.
 */
const props = withDefaults(
  defineProps<{
    categories: string[]
    series: SeriesDef[]
    hidden?: string[]
    stacked?: boolean
    average?: boolean
    unit: IndicatorUnit
    label?: string
    axisName?: string
    ink: Ink
    chartId: string
    showTip?: boolean
    links?: (string | null)[]
  }>(),
  { hidden: () => [], stacked: false, average: false, label: 'Chart', axisName: 'group', showTip: false, links: () => [] },
)
const emit = defineEmits<{ hover: [reading: Reading | null]; open: [to: string] }>()

const font = fontFamily()
const uid = computed(() => props.chartId.replace(/[^a-z0-9_-]/gi, ''))
const wrap = ref<HTMLElement>()
const W = ref(0)
const H = ref(0)
let stop = () => {}
onMounted(() => (stop = observeSize(wrap.value, ({ width, height }) => ((W.value = width), (H.value = height)))))
onBeforeUnmount(() => stop())
const ready = computed(() => W.value > 80 && H.value > 40)

const n = computed(() => props.categories.length)
const off = computed(() => new Set(props.hidden))
const vis = computed(() => props.series.map((s, j) => ({ ...s, j })).filter((s) => !off.value.has(s.key)))
const stackedOn = computed(() => props.stacked && props.series.length > 1)
const num = (v: unknown) => Math.max(0, Number(v) || 0)
const fmt = (v: unknown) => fmtValue(Math.round((Number(v) || 0) * 100) / 100, props.unit)

const totals = computed(() => Array.from({ length: n.value }, (_, i) => vis.value.reduce((t, s) => t + num(s.data[i]), 0)))
const max = computed(() => {
  if (stackedOn.value || vis.value.length <= 1) return Math.max(...totals.value, 0) || 1
  return Math.max(...vis.value.flatMap((s) => s.data.map(num)), 0) || 1
})
const mean = computed(() =>
  props.average && n.value >= 2 && (vis.value.length === 1 || stackedOn.value) ? totals.value.reduce((t, v) => t + v, 0) / n.value : null,
)

// ── Layout ──
const TOPPAD = computed(() => (mean.value !== null ? 26 : 2))
const rowH = computed(() => Math.min(40, Math.max(28, (H.value - TOPPAD.value) / Math.max(1, n.value))))
const svgH = computed(() => Math.ceil(TOPPAD.value + n.value * rowH.value + 2))
const rowY = (i: number) => TOPPAD.value + i * rowH.value
const labelW = computed(() => Math.min(W.value * 0.36, Math.max(40, ...props.categories.map((c) => textWidth(c, 12) + 2))))
const valueTexts = computed(() => totals.value.map((t) => fmt(t)))
const valueW = computed(() => Math.max(24, ...valueTexts.value.map((t) => textWidth(t, 12, 600))))
const trackX = computed(() => Math.round(6 + labelW.value + 12))
const trackW = computed(() => Math.max(10, W.value - trackX.value - valueW.value - 18))
const k = computed(() => (stackedOn.value ? 1 : Math.max(1, vis.value.length)))
const barH = computed(() => (k.value === 1 ? Math.min(14, rowH.value * 0.42) : Math.min(rowH.value * 0.62, k.value * 9)))

// ── Motion ──
const target = computed<TweenTarget | null>(() => {
  if (!n.value || !ready.value) return null
  const cells: number[] = []
  const slot: number[] = []
  props.series.forEach((s) => {
    for (let i = 0; i < n.value; i++) {
      cells.push(off.value.has(s.key) ? 0 : num(s.data[i]))
      slot.push(i)
    }
  })
  return { sig: JSON.stringify([props.categories, props.series.map((s) => s.key), stackedOn.value]), cells, slot, slots: n.value, scalars: [max.value, mean.value ?? 0] }
})
const tween = useTween(target, { duration: 640 * PACE, stagger: 0.5 })
const val = (j: number, i: number) => tween.value?.cells[j * n.value + i] ?? 0
const len = (v: number) => (v / (tween.value?.scalars[0] || 1)) * trackW.value

// A gradient runs along the value scale: the longer the bar, the deeper its end.
const gradients = computed(() => vis.value.filter((s) => s.stops.length > 1).map((s) => ({ id: `${uid.value}-g${s.key}`, from: s.stops[1]!, to: s.stops[0]! })))
const paint = (s: SeriesDef) => (s.stops.length > 1 ? `url(#${uid.value}-g${s.key})` : s.stops[0]!)

const rows = computed(() =>
  props.categories.map((c, i) => {
    const mid = rowY(i) + rowH.value / 2
    const bars: { key: string; fill: string; d: string }[] = []
    if (stackedOn.value) {
      let x = trackX.value
      const parts = vis.value.map((s) => ({ s, l: len(val(s.j, i)) })).filter((p) => p.l > 0.05)
      parts.forEach(({ s, l }, m) => {
        const last = m === parts.length - 1
        bars.push({ key: s.key, fill: paint(s), d: hbarPath(x, mid - barH.value / 2, last ? l : Math.max(0.5, l - 1.5), barH.value, last ? Math.min(4, barH.value / 2) : 0) })
        x += l
      })
    } else {
      const each = k.value === 1 ? barH.value : (barH.value - (k.value - 1) * 2) / k.value
      vis.value.forEach((s, m) => {
        const top = mid - barH.value / 2 + m * (each + 2)
        bars.push({ key: s.key, fill: paint(s), d: hbarPath(trackX.value, top, len(val(s.j, i)), each, Math.min(4, each / 2)) })
      })
    }
    return { i, mid, bars, label: truncate(c, labelW.value, 12), value: valueTexts.value[i] ?? '' }
  }),
)

const avgText = computed(() => (mean.value === null ? '' : `Avg ${compact(mean.value)}`))
const pillW = computed(() => Math.ceil(textWidth(avgText.value, 10.5, 600) + 14))
const avgX = computed(() => (mean.value === null || !tween.value ? null : Math.round(trackX.value + len(tween.value.scalars[1] ?? 0)) + 0.5))
const pillX = computed(() => Math.min(Math.max((avgX.value ?? 0) - pillW.value / 2, trackX.value - 4), W.value - pillW.value - 2))

// ── Pointer and keys ──
const active = ref<number | null>(null)
function rowAt(e: PointerEvent | MouseEvent): number | null {
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
  const i = Math.floor((e.clientY - rect.top - TOPPAD.value) / rowH.value)
  return i >= 0 && i < n.value ? i : null
}
function onMove(e: PointerEvent) {
  active.value = rowAt(e)
}
function onLeave(e: PointerEvent) {
  if (e.pointerType === 'mouse') active.value = null
}
function onClick(e: MouseEvent) {
  const i = rowAt(e)
  const to = i === null ? null : props.links[i]
  if (to) emit('open', to)
}
function onFocus(e: FocusEvent) {
  if ((e.currentTarget as HTMLElement).matches(':focus-visible') && n.value) active.value ??= 0
}
function onKey(e: KeyboardEvent) {
  const last = n.value - 1
  if (e.key === 'Escape') {
    active.value = null
    return
  }
  if (e.key === 'Enter' && active.value !== null && props.links[active.value]) {
    emit('open', props.links[active.value]!)
    return
  }
  const from = active.value ?? -1
  const moves: Record<string, number> = { ArrowDown: from + 1, ArrowRight: from + 1, ArrowUp: from - 1, ArrowLeft: from - 1, Home: 0, End: last }
  const next = moves[e.key]
  if (next === undefined || last < 0) return
  e.preventDefault()
  active.value = Math.min(last, Math.max(0, next))
}
watch(
  () => props.categories,
  () => (active.value = null),
)

const reading = computed<Reading | null>(() => {
  const i = active.value
  if (i === null || i >= n.value) return null
  return {
    index: i,
    label: String(props.categories[i]),
    value: Math.round((totals.value[i] ?? 0) * 100) / 100,
    prev: null,
    prevLabel: null,
    mean: mean.value,
    rows: vis.value.map((s) => ({ key: s.key, name: s.name, color: s.stops[0]!, value: fmt(s.data[i]) })),
  }
})
watch(reading, (r) => emit('hover', r))
const tip = computed(() => {
  const r = reading.value
  if (!r || !props.showTip) return null
  const below = rowY(r.index) + rowH.value + 2
  const flip = below + 90 > svgH.value && rowY(r.index) > 90
  return { head: r.label, rows: r.rows, style: { right: `${valueW.value + 18}px`, ...(flip ? { bottom: `${svgH.value - rowY(r.index) + 2}px` } : { top: `${below}px` }) } }
})
const valueText = computed(() => {
  const i = active.value ?? 0
  return n.value ? `${props.categories[i]}: ${valueTexts.value[i]}` : 'No data'
})
const summary = computed(() => {
  if (!n.value) return `${props.label}: no data`
  const top = props.categories
    .slice(0, 3)
    .map((c, i) => `${c} ${valueTexts.value[i]}`)
    .join(', ')
  return `${props.label}. ${top}${n.value > 3 ? `, and ${n.value - 3} more` : ''}.`
})
</script>

<template>
  <div ref="wrap" class="relative h-full w-full overflow-x-hidden overflow-y-auto [scrollbar-width:thin]">
    <div v-if="ready" class="relative" :style="{ height: `${svgH}px` }">
      <svg :data-chart="chartId" xmlns="http://www.w3.org/2000/svg" :width="W" :height="svgH" :viewBox="`0 0 ${W} ${svgH}`" :font-family="font" class="block" role="img" :aria-label="summary">
        <defs>
          <linearGradient v-for="g in gradients" :id="g.id" :key="g.id" gradientUnits="userSpaceOnUse" :x1="trackX" y1="0" :x2="trackX + trackW" y2="0">
            <stop offset="0" :stop-color="g.from" />
            <stop offset="1" :stop-color="g.to" />
          </linearGradient>
        </defs>

        <rect v-if="active !== null" x="0" :y="rowY(active) + 1" :width="W" :height="rowH - 2" rx="8" :fill="ink.band" />

        <g v-for="row in rows" :key="row.i" class="mark" :opacity="active !== null && row.i !== active ? 0.4 : 1">
          <text x="6" :y="row.mid" dy="0.34em" font-size="12" :fill="ink.soft">{{ row.label }}</text>
          <rect :x="trackX" :y="row.mid - barH / 2" :width="trackW" :height="barH" :rx="Math.min(4, barH / 2)" :fill="ink.track" />
          <path v-for="b in row.bars" :key="b.key" :d="b.d" :fill="b.fill" />
          <text :x="W - 6" :y="row.mid" dy="0.34em" text-anchor="end" font-size="12" font-weight="600" :fill="ink.text">{{ row.value }}</text>
        </g>

        <g v-if="avgX !== null">
          <line :x1="avgX" :x2="avgX" :y1="TOPPAD - 3" :y2="svgH - 2" :stroke="ink.surface" stroke-width="3.5" opacity="0.85" />
          <line :x1="avgX" :x2="avgX" :y1="TOPPAD - 3" :y2="svgH - 2" :stroke="ink.strong" stroke-width="1.25" stroke-dasharray="4 3" />
          <rect :x="pillX" y="2" :width="pillW" height="18" rx="9" :fill="ink.strong" />
          <text :x="pillX + pillW / 2" y="11" dy="0.34em" text-anchor="middle" font-size="10.5" font-weight="600" :fill="ink.onStrong">{{ avgText }}</text>
        </g>
      </svg>

      <div
        class="ch-scrubber absolute inset-0"
        :class="{ 'is-link': active !== null && links[active] }"
        role="slider"
        tabindex="0"
        :aria-label="`${label}, explore by ${axisName}`"
        aria-orientation="vertical"
        :aria-valuemin="1"
        :aria-valuemax="Math.max(1, n)"
        :aria-valuenow="(active ?? 0) + 1"
        :aria-valuetext="valueText"
        @pointermove="onMove"
        @pointerdown="onMove"
        @pointerleave="onLeave"
        @click="onClick"
        @keydown="onKey"
        @blur="active = null"
        @focus="onFocus"
      />

      <div v-if="tip" class="ch-tip pointer-events-none absolute z-10" :style="tip.style">
        <div class="ch-tip-head">{{ tip.head }}</div>
        <div v-for="r in tip.rows" :key="r.key" class="ch-tip-row">
          <span class="ch-tip-bar" :style="{ background: r.color }" /><span class="ch-tip-val">{{ r.value }}</span><span class="ch-tip-lab">{{ r.name }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.mark {
  transition: opacity 0.18s ease;
}
.ch-scrubber {
  border-radius: 0.5rem;
}
.ch-scrubber.is-link {
  cursor: pointer;
}
@media (prefers-reduced-motion: reduce) {
  .mark {
    transition: none;
  }
}
</style>
