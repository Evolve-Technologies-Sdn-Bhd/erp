<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { IndicatorUnit } from '@/api/boards'
import { PACE, fontFamily, mix, observeSize, reducedMotion, sector, truncate, type Ink } from './chartKit'
import { fmtValue, type Change } from './format'

/**
 * A gauge (MES GaugeChart, after the Keitoto budget allocation): the total against its target, as a half ring of 14
 * segments. Each segment is an equal part of the target and lights once it is reached, deep at the start and light at
 * the tip. Point at one, drag along, or use the arrow keys: the middle tells what it stands for and how far away it is.
 */
const props = withDefaults(
  defineProps<{
    total: number
    /** The period before's total: the change, and the target when none is set. */
    previous?: number | null
    target?: number | null
    change?: Change | null
    /** "the month before" */
    compareText?: string
    better?: 'up' | 'down'
    stops: string[]
    measureLabel?: string
    nowLabel?: string
    unit: IndicatorUnit
    ink: Ink
    dark?: boolean
    chartId: string
  }>(),
  { previous: null, target: null, change: null, compareText: 'the period before', better: 'up', measureLabel: 'Total', nowLabel: 'This period', dark: false },
)

const N = 14
const START = -90.25 // degrees clockwise from 12 o'clock: just under 9 o'clock…
const END = 90 // …to 3 o'clock
const GAP = 1.75
const STATS_H = 44
const font = fontFamily()
const reduced = reducedMotion()

// ── Size: the figures, then the half ring under them ──
const wrap = ref<HTMLElement>()
const W = ref(0)
const H = ref(0)
let stopSize = () => {}
onMounted(() => (stopSize = observeSize(wrap.value, ({ width, height }) => ((W.value = width), (H.value = height)))))
const R = computed(() => Math.max(0, Math.floor(Math.min(W.value / 2 - 4, H.value - STATS_H - 18, 240))))
const ready = computed(() => R.value > 60)
const cx = computed(() => W.value / 2)
const cy = computed(() => STATS_H + 14 + R.value)
const svgH = computed(() => Math.ceil(cy.value + 3))
const inner = computed(() => R.value * 0.75)
const valueSize = computed(() => Math.round(Math.min(26, Math.max(15, R.value * 0.12))))
const y3 = computed(() => cy.value - R.value * 0.12)
const y2 = computed(() => y3.value - 20)
const y1 = computed(() => y2.value - valueSize.value - 4)

// ── The target, and how many segments it lights ──
const roundUp = (v: number) => {
  if (!(v > 0)) return 1
  const mag = 10 ** Math.floor(Math.log10(v))
  for (const f of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (f * mag >= v) return f * mag
  return 10 * mag
}
const targetFrom = computed(() => ((props.target ?? 0) > 0 ? 'set' : (props.previous ?? 0) > 0 ? 'previous' : 'round'))
const target = computed(() => ((props.target ?? 0) > 0 ? props.target! : (props.previous ?? 0) > 0 ? props.previous! : roundUp(props.total * 1.25)))
const targetWord = computed(() => (targetFrom.value === 'previous' ? props.compareText : targetFrom.value === 'set' ? 'target' : 'the scale'))
const lit = computed(() => (target.value > 0 && props.total > 0 ? Math.min(N, Math.floor((props.total / target.value) * N + 1e-9)) : 0))

// ── Colour: the reached segments run from deep at the start to light at the tip ──
const ramp = computed(() => {
  const a = props.stops[0]!
  const b = props.stops.length > 1 ? props.stops[1]! : a
  const deep = mix(a, props.dark ? '#ffffff' : '#000000', props.dark ? 0.15 : 0.35)
  const light = mix(b, props.ink.surface, 0.6)
  return { deep, mid: a, light }
})
const rampAt = (i: number, count: number) => {
  const t = count > 1 ? Math.min(i, count - 1) / (count - 1) : 0
  const { deep, mid, light } = ramp.value
  return t < 0.5 ? mix(deep, mid, t * 2) : mix(mid, light, (t - 0.5) * 2)
}
const onTheWay = computed(() => mix(mix(ramp.value.light, props.ink.surface, 0.5), props.ink.track.startsWith('#') ? props.ink.track : props.ink.surface, 0.5))

// ── The segment pointed at; at rest, the last one reached ──
const inspect = ref<number | null>(null)
const resting = computed(() => Math.max(0, lit.value - 1))
const active = computed(() => inspect.value)
const k = ref(0)
watch([active, resting], ([a, r]) => (k.value = a ?? r), { immediate: true })
const milestone = computed(() => (target.value * (k.value + 1)) / N)
const toGo = computed(() => Math.max(0, milestone.value - props.total))
const reached = computed(() => toGo.value < 0.005)

// ── Layout of the segments ──
const arcs = computed(() => {
  const sweep = (END - START - (N - 1) * GAP) / N
  return Array.from({ length: N }, (_, i) => {
    const a0 = START + i * (sweep + GAP)
    return { a0, a1: a0 + sweep, mid: a0 + sweep / 2 }
  })
})
const pitch = computed(() => (END - START + GAP) / N)
// Another value lights the newly reached segments one after another, or drains the ones no longer reached.
const litBefore = ref(0)
watch(lit, (_, old) => (litBefore.value = old ?? 0))
const entering = ref(true)
const segs = computed(() =>
  arcs.value.map((arc, i) => {
    const mid = (arc.mid * Math.PI) / 180
    const isLit = i < lit.value
    const before = litBefore.value
    let delay = '0ms'
    if (!entering.value) {
      if (isLit && i >= before) delay = `${(i - before) * 55 * PACE}ms`
      else if (!isLit && i < before) delay = `${(before - 1 - i) * 55 * PACE}ms`
    }
    return {
      i,
      d: sector(R.value, R.value, inner.value, arc.a0 / 360, arc.a1 / 360, 0, R.value / 58),
      lit: isLit,
      color: rampAt(i, lit.value),
      onTheWay: active.value !== null && !isLit && i <= active.value,
      dim: active.value !== null && isLit && i > active.value,
      // the entrance: each rises out of the ring's middle, then the reached ones light
      dx: Math.round(-14 * Math.sin(mid) * 100) / 100,
      dy: Math.round(14 * Math.cos(mid) * 100) / 100,
      at: Math.round((120 + i * 34) * PACE),
      lightAt: Math.round((520 + i * 70) * PACE),
      delay,
    }
  }),
)
let timer = 0
watch(
  ready,
  (r) => {
    if (!r) return
    clearTimeout(timer)
    entering.value = true
    timer = window.setTimeout(() => (entering.value = false), (520 + N * 70 + 600) * PACE)
  },
  { immediate: true },
)
onBeforeUnmount(() => {
  clearTimeout(timer)
  stopSize()
})

// ── Pointer and keys ──
function segmentAt(e: PointerEvent): number | null {
  const box = (e.currentTarget as HTMLElement).getBoundingClientRect()
  const x = e.clientX - box.left - R.value
  const y = e.clientY - box.top - R.value
  const r = Math.hypot(x, y)
  if (r < inner.value - 14 || r > R.value + 8) return null
  const angle = (Math.atan2(x, -y) * 180) / Math.PI
  return Math.min(N - 1, Math.max(0, Math.round((angle - arcs.value[0]!.mid) / pitch.value)))
}
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    inspect.value = null
    return
  }
  const at = active.value ?? resting.value
  const moves: Record<string, number> = { ArrowRight: at + 1, ArrowUp: at + 1, ArrowLeft: at - 1, ArrowDown: at - 1, Home: 0, End: N - 1 }
  const next = moves[e.key]
  if (next === undefined) return
  e.preventDefault()
  inspect.value = Math.min(N - 1, Math.max(0, next))
}

// ── Words and numbers, counting to each new value ──
const fmt = (v: number) => fmtValue(Math.round((Number(v) || 0) * 100) / 100, props.unit)
const shareText = (v: number) => `${Math.round(v)}%`
const centerLabel = computed(() => truncate(props.measureLabel, inner.value * 1.6, 12.5))
const changeText = computed(() => (props.change ? `${props.change.dir === 'up' ? '+' : props.change.dir === 'down' ? '−' : ''}${props.change.text}` : ''))
const phraseShort = computed(() => truncate(`vs ${props.compareText}`, Math.max(40, inner.value * 1.6 - 60), 12))
const toneGood = computed(() => (props.dark ? '#4ade80' : '#15803d'))
const toneColor = computed(() => (props.change?.tone === 'good' ? toneGood.value : props.change?.tone === 'bad' ? (props.dark ? '#f87171' : '#c62828') : props.ink.soft))
function useCount(source: () => number, ms: () => number) {
  const shown = ref(0)
  let raf = 0
  watch(
    source,
    (to) => {
      cancelAnimationFrame(raf)
      if (reduced || typeof requestAnimationFrame !== 'function') {
        shown.value = to
        return
      }
      const from = shown.value
      const start = performance.now()
      const step = (now: number) => {
        const p = Math.min(1, (now - start) / ms())
        const v = from + (to - from) * (1 - 2 ** (-10 * p))
        shown.value = p >= 1 ? to : Number.isInteger(to) ? Math.round(v) : v
        if (p < 1) raf = requestAnimationFrame(step)
      }
      raf = requestAnimationFrame(step)
    },
    { immediate: true },
  )
  onBeforeUnmount(() => cancelAnimationFrame(raf))
  return shown
}
const totalShown = useCount(
  () => props.total,
  () => 1600 * PACE,
)
const targetShown = useCount(
  () => target.value,
  () => 1400 * PACE,
)
const milestoneShown = useCount(
  () => milestone.value,
  () => 450,
)
const stats = computed(() => {
  const w = (label: string) => 22 + label.length * 6.6
  // No target and nothing before: the ring runs to a round figure, which is a scale, not a goal.
  const targetLabel = targetFrom.value === 'previous' ? props.compareText.replace(/^the /, 'The ') : targetFrom.value === 'set' ? 'Target' : 'Scale'
  return [
    { key: 'now', label: props.nowLabel, x: W.value * 0.27, w: w(props.nowLabel), swatch: props.stops[0]!, shown: totalShown.value },
    { key: 'target', label: targetLabel, x: W.value * 0.73, w: w(targetLabel), swatch: props.ink.base, shown: targetShown.value },
  ]
})

const valueText = (i: number) => {
  const amount = (target.value * (i + 1)) / N
  const left = Math.max(0, amount - props.total)
  return `${shareText(((i + 1) / N) * 100)} of ${targetWord.value}, ${fmt(amount)}: ${left >= 0.005 ? `${fmt(left)} ${props.better === 'down' ? 'below it' : 'to go'}` : props.better === 'down' ? 'passed' : 'reached'}`
}
const summary = computed(() => `${props.measureLabel}: ${fmt(props.total)} of ${fmt(target.value)} (${targetWord.value}), ${lit.value} of ${N} segments reached.`)
</script>

<template>
  <div ref="wrap" class="relative h-full w-full" :style="{ '--pace': PACE }">
    <svg v-if="ready" :data-chart="chartId" xmlns="http://www.w3.org/2000/svg" :width="W" :height="svgH" :viewBox="`0 0 ${W} ${svgH}`" :font-family="font" class="block" role="img" :aria-label="summary">
      <!-- The two figures over the gauge -->
      <g v-for="(s, i) in stats" :key="s.key" :class="{ 'is-entering': entering }" class="gg-stat" :style="{ '--at': `${i * 90 * PACE}ms` }">
        <rect :x="s.x - s.w / 2" y="2" width="16" height="6" rx="3" :fill="s.swatch" />
        <text :x="s.x - s.w / 2 + 22" y="5" dy="0.34em" font-size="12" font-weight="500" :fill="ink.muted">{{ s.label }}</text>
        <text :x="s.x" y="34" text-anchor="middle" font-size="19" font-weight="600" letter-spacing="-0.02em" :fill="ink.text">{{ fmt(s.shown) }}</text>
      </g>

      <!-- The segments: grey under every one, the reached ones in their shade -->
      <g :transform="`translate(${cx - R} ${cy - R})`">
        <g v-for="seg in segs" :key="seg.i" class="gg-seg" :class="{ 'is-entering': entering }" :style="{ '--dx': `${seg.dx}px`, '--dy': `${seg.dy}px`, '--at': `${seg.at}ms` }">
          <path :d="seg.d" class="gg-track" :style="{ fill: seg.onTheWay ? onTheWay : ink.track }" />
          <path
            :d="seg.d"
            class="gg-fill"
            :style="{ fill: seg.color, opacity: seg.lit ? 1 : 0, fillOpacity: seg.dim ? 0.35 : 1, transitionDelay: seg.delay, '--light': `${seg.lightAt}ms` }"
            :class="{ 'is-lighting': entering && seg.lit }"
          />
        </g>
      </g>

      <!-- The middle: the total and its change, or the segment pointed at -->
      <g class="gg-text" :style="{ opacity: active === null ? 1 : 0 }">
        <text :x="cx" :y="y1" text-anchor="middle" font-size="12.5" :fill="ink.muted">{{ centerLabel }}</text>
        <text :x="cx" :y="y2" text-anchor="middle" :font-size="valueSize" font-weight="600" letter-spacing="-0.02em" :fill="ink.text">{{ fmt(totalShown) }}</text>
        <text v-if="change" :x="cx" :y="y3" text-anchor="middle" font-size="12" :fill="ink.muted">
          <tspan font-weight="600" :fill="toneColor">{{ changeText }}</tspan> {{ phraseShort }}
        </text>
      </g>
      <g class="gg-text" :style="{ opacity: active === null ? 0 : 1 }" aria-hidden="true">
        <text :x="cx" :y="y1" text-anchor="middle" font-size="12.5" :fill="ink.muted">{{ shareText(((k + 1) / N) * 100) }} of {{ targetWord }}</text>
        <text :x="cx" :y="y2" text-anchor="middle" :font-size="valueSize" font-weight="600" letter-spacing="-0.02em" :fill="ink.text">{{ fmt(milestoneShown) }}</text>
        <text :x="cx" :y="y3" text-anchor="middle" font-size="12" :fill="ink.muted">
          <tspan v-if="reached" font-weight="600" :fill="toneGood">{{ better === 'down' ? 'Passed' : 'Reached' }}</tspan>
          <template v-else
            ><tspan font-weight="600" :fill="ink.soft">{{ fmt(toGo) }}</tspan> {{ better === 'down' ? 'below it' : 'to go' }}</template
          >
        </text>
      </g>
    </svg>

    <!-- The slider over the half ring -->
    <div
      v-if="ready"
      class="gg-scrubber absolute"
      role="slider"
      tabindex="0"
      :aria-label="`${measureLabel}: ${fmt(total)} of ${fmt(target)}`"
      aria-orientation="horizontal"
      :aria-valuemin="1"
      :aria-valuemax="N"
      :aria-valuenow="(active ?? resting) + 1"
      :aria-valuetext="valueText(active ?? resting)"
      :style="{ left: `${cx - R}px`, top: `${cy - R}px`, width: `${2 * R}px`, height: `${R}px`, borderRadius: `${R}px ${R}px 0 0` }"
      @pointermove="(e) => (inspect = segmentAt(e))"
      @pointerdown="(e) => (inspect = segmentAt(e))"
      @pointerleave="(e) => e.pointerType === 'mouse' && (inspect = null)"
      @focus="(e) => (e.currentTarget as HTMLElement).matches(':focus-visible') && (inspect = resting)"
      @blur="inspect = null"
      @keydown="onKey"
    />
  </div>
</template>

<style scoped>
.gg-seg.is-entering {
  animation: gg-rise calc(700ms * var(--pace)) cubic-bezier(0.16, 1, 0.3, 1) both;
  animation-delay: var(--at);
}
@keyframes gg-rise {
  from {
    opacity: 0;
    transform: translate(var(--dx), var(--dy));
  }
}
.gg-fill {
  transition:
    opacity calc(480ms * var(--pace)) ease,
    fill 0.3s ease,
    fill-opacity 0.3s ease;
}
.gg-fill.is-lighting {
  animation: gg-light calc(520ms * var(--pace)) ease-out both;
  animation-delay: var(--light);
}
@keyframes gg-light {
  from {
    opacity: 0;
  }
}
.gg-track {
  transition: fill 0.2s ease;
}
.gg-text {
  transition: opacity 0.2s ease;
}
.gg-stat.is-entering {
  animation: gg-in calc(600ms * var(--pace)) ease-out both;
  animation-delay: var(--at);
}
@keyframes gg-in {
  from {
    opacity: 0;
    transform: translateY(6px);
  }
}
.gg-scrubber {
  cursor: pointer;
  touch-action: pan-y;
}
.gg-scrubber:focus-visible {
  outline: 2px solid var(--erp-text);
  outline-offset: 2px;
}
@media (prefers-reduced-motion: reduce) {
  .gg-seg.is-entering,
  .gg-fill.is-lighting,
  .gg-stat.is-entering {
    animation: none;
  }
  .gg-fill,
  .gg-track,
  .gg-text {
    transition: none;
  }
}
</style>
