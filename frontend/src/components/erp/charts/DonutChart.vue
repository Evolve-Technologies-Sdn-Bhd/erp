<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { IndicatorUnit } from '@/api/boards'
import { OTHER, PACE, Spring, TAU, breadth, fontFamily, observeSize, reducedMotion, sector, springOf, type Ink } from './chartKit'
import CountNumber from './CountNumber.vue'
import { fmtValue } from './format'

/**
 * A few parts of one whole (MES DonutChart, after the uiarc donut). Rounded segments with an even gap; the part under
 * the pointer slides out and the middle rolls to it. The list beside it shows or hides each part, and the ring closes
 * up around what is left. Small parts share one "Other".
 */
const props = withDefaults(
  defineProps<{
    categories: string[]
    values: number[]
    colors: string[]
    otherColor?: string
    unit: IndicatorUnit
    /** What the middle says under the total, such as the measure. */
    centerLabel?: string
    totalLabel?: string
    label?: string
    ink: Ink
    chartId: string
  }>(),
  { otherColor: '#c4c4cc', centerLabel: '', totalLabel: 'Total', label: 'Chart' },
)

interface Slice {
  key: string
  label: string
  value: number
  color: string
  members?: Slice[]
}
interface Seg {
  start: Spring
  end: Spring
  lift: Spring
}

// Parts below this share join "Other", and no more than this many are drawn.
const GROUP_BELOW = 0.04
const MAX_PARTS = 6
const LIFT = 4
const GROW = 2
const MARGIN = 7
const GAP = 3
const OTHER_KEY = '__other'
const REVEAL = springOf(0.72 * PACE)
const SETTLE = springOf(0.5 * PACE)
const POP = springOf(0.3, 0, 0.002)

const font = fontFamily()
const reduced = reducedMotion()

// ── Size: the ring beside its list when there is room, else above it ──
const wrap = ref<HTMLElement>()
const W = ref(0)
const H = ref(0)
let stopSize = () => {}
onMounted(() => (stopSize = observeSize(wrap.value, ({ width, height }) => ((W.value = width), (H.value = height)))))
const wide = computed(() => W.value >= 360)
const legendMax = computed(() => Math.min(slices.value.length * 32 + 6, Math.max(72, H.value * 0.6)))
const S = computed(() =>
  Math.floor(Math.max(0, wide.value ? Math.min(H.value, W.value * 0.48, 240) : Math.min(W.value, H.value - legendMax.value - 12, 200))),
)
const ready = computed(() => S.value > 70)
const c = computed(() => S.value / 2)
const outer = computed(() => c.value - MARGIN)
const thickness = computed(() => Math.min(28, Math.max(12, S.value * 0.12)))
const inner = computed(() => Math.max(8, outer.value - thickness.value))
const corner = computed(() => Math.min(4, thickness.value / 4))
const valueSize = computed(() => Math.round(Math.min(22, Math.max(14, inner.value * 0.3))))
/** A long figure shrinks so it stays inside the ring. */
const fitSize = (v: number) => {
  const room = inner.value * 1.7
  const text = fmt(v)
  return Math.max(11, Math.min(valueSize.value, Math.floor(room / Math.max(1, text.length * 0.6))))
}

// ── The parts ──
const num = (v: unknown) => Math.max(0, Number(v) || 0)
const slices = computed<Slice[]>(() => {
  const parts = props.categories
    .map((cat, i) => ({ key: String(cat), label: String(cat), value: num(props.values[i]), color: props.colors[i] ?? props.otherColor }))
    .filter((p) => p.value > 0)
  const all = parts.reduce((t, p) => t + p.value, 0)
  if (!all) return []
  const ranked = [...parts].sort((a, b) => b.value - a.value)
  const keep = new Set(ranked.filter((p, rank) => p.value / all >= GROUP_BELOW && rank < MAX_PARTS - 1 && p.label !== OTHER).map((p) => p.key))
  const rest = parts.filter((p) => !keep.has(p.key))
  // Grouping one part would hide it for nothing.
  if (rest.length < 2) return parts
  return [...parts.filter((p) => keep.has(p.key)), { key: OTHER_KEY, label: OTHER, value: rest.reduce((t, p) => t + p.value, 0), color: props.otherColor, members: rest }]
})
const hidden = ref(new Set<string>())
watch(
  () => props.categories.join('|'),
  () => (hidden.value = new Set()),
)
const visible = computed(() => slices.value.filter((s) => !hidden.value.has(s.key)))
const total = computed(() => Math.round(visible.value.reduce((t, s) => t + s.value, 0) * 100) / 100)

// ── Motion: each part's start and end on the ring, and its lift ──
const segs = new Map<string, Seg>()
const leaving = new Set<string>()
const drawn = ref<Slice[]>([])
const tick = ref(0)
let targets = new Map<string, { start: number; end: number }>()
let raf = 0
let last = 0
function loop(now: number) {
  const dt = Math.min(0.05, (now - last) / 1000)
  last = now
  let moving = false
  for (const s of segs.values()) {
    if (s.start.step(dt)) moving = true
    if (s.end.step(dt)) moving = true
    if (s.lift.step(dt)) moving = true
  }
  for (const key of [...leaving]) {
    const s = segs.get(key)
    if (!s || (!s.start.moving && !s.end.moving)) {
      segs.delete(key)
      leaving.delete(key)
      drawn.value = drawn.value.filter((d) => d.key !== key)
    }
  }
  tick.value++
  raf = moving ? requestAnimationFrame(loop) : 0
}
function kick() {
  if (raf || typeof requestAnimationFrame !== 'function') return
  last = performance.now()
  raf = requestAnimationFrame(loop)
}
onBeforeUnmount(() => {
  cancelAnimationFrame(raf)
  stopSize()
})

/** Turns of the ring for each part in order; a hidden part closes where it sits. */
function layout(list: Slice[]) {
  const sum = list.reduce((t, s) => t + (hidden.value.has(s.key) ? 0 : s.value), 0) || 1
  let at = 0
  return new Map(
    list.map((s) => {
      const arc = { start: at, end: at + (hidden.value.has(s.key) ? 0 : s.value / sum) }
      at = arc.end
      return [s.key, arc]
    }),
  )
}

const signature = computed(() => slices.value.map((s) => `${s.key}:${s.value}${hidden.value.has(s.key) ? 'h' : ''}`).join('|'))
watch(
  [signature, ready],
  () => {
    if (!ready.value) return
    const now = slices.value
    // Leaving parts stay drawn in their old place while they close.
    const order = [...now]
    drawn.value.forEach((item, index) => {
      if (order.some((s) => s.key === item.key)) return
      const before = drawn.value
        .slice(0, index)
        .reverse()
        .find((p) => order.some((s) => s.key === p.key))
      order.splice(before ? order.findIndex((s) => s.key === before.key) + 1 : 0, 0, { ...item, value: 0 })
    })
    drawn.value = order
    const goal = layout(now)
    targets = goal
    const first = segs.size === 0
    const place = (index: number) => {
      const before = order
        .slice(0, index)
        .reverse()
        .find((it) => goal.has(it.key))
      return before ? goal.get(before.key)!.end : 0
    }
    order.forEach((item, index) => {
      const gone = !goal.has(item.key)
      const to = goal.get(item.key) ?? { start: place(index), end: place(index) }
      let seg = segs.get(item.key)
      if (!seg) {
        // A new part opens from the edge of the one before it, as it is now.
        const prior = order
          .slice(0, index)
          .reverse()
          .map((e) => segs.get(e.key))
          .find(Boolean)
        const from = first ? 0 : prior ? prior.end.x : 0
        seg = { start: new Spring(from), end: new Spring(from), lift: new Spring(0) }
        segs.set(item.key, seg)
      }
      if (gone) leaving.add(item.key)
      else leaving.delete(item.key)
      if (reduced) {
        seg.start.jump(to.start)
        seg.end.jump(to.end)
      } else if (first) {
        // One sweep: every part leaves the top together, each trailing edge a beat behind the one before.
        seg.start.set(to.start, REVEAL)
        seg.end.set(to.end, REVEAL, (0.04 + index * 0.05) * PACE)
      } else {
        seg.start.set(to.start, SETTLE)
        seg.end.set(to.end, SETTLE)
      }
    })
    if (reduced) {
      for (const key of leaving) segs.delete(key)
      drawn.value = drawn.value.filter((d) => !leaving.has(d.key))
      leaving.clear()
      tick.value++
    }
    kick()
  },
  { immediate: true },
)

// ── Picking a part ──
const preview = ref<string | null>(null)
const selected = ref<string | null>(null)
const current = computed(() => [preview.value, selected.value].find((k) => k && visible.value.some((s) => s.key === k)) ?? null)
watch([current, () => drawn.value.length], () => {
  for (const [key, s] of segs) {
    const to = key === current.value ? 1 : 0
    if (reduced) s.lift.jump(to)
    else if (s.lift.to !== to || s.lift.moving) s.lift.set(to, POP)
  }
  if (reduced) tick.value++
  kick()
})

// Drawn each frame from where every part is now.
const paths = computed(() => {
  void tick.value
  const colorNow = new Map(slices.value.map((s) => [s.key, s.color]))
  return drawn.value.map((item) => {
    const s = segs.get(item.key)
    const base = { key: item.key, fill: colorNow.get(item.key) ?? item.color, label: item.label, value: item.value, hidden: hidden.value.has(item.key) }
    if (!s) return { ...base, d: '', fo: 0, transform: undefined as string | undefined }
    const start = s.start.x
    const end = s.end.x
    const lift = Math.max(0, s.lift.x)
    const R = outer.value + lift * GROW
    const mid = ((start + end) / 2) * TAU - Math.PI / 2
    const dist = lift * LIFT
    return {
      ...base,
      d: sector(c.value, R, inner.value - lift * GROW * 0.5, start, end, GAP, corner.value),
      fo: Math.round(Math.min(1, Math.max(0, (breadth(R, start, end, GAP) - 1) / 3)) * 100) / 100,
      transform: dist > 0.01 ? `translate(${(Math.cos(mid) * dist).toFixed(2)} ${(Math.sin(mid) * dist).toFixed(2)})` : undefined,
    }
  })
})

// One handler for the whole ring: the angle picks the part, so crossing a gap never drops the hover.
const svgEl = ref<SVGSVGElement>()
function hit(e: PointerEvent | MouseEvent): string | null | undefined {
  const box = svgEl.value?.getBoundingClientRect()
  if (!box?.width) return undefined
  const x = e.clientX - box.left - c.value
  const y = e.clientY - box.top - c.value
  const radius = Math.hypot(x, y)
  if (radius < inner.value - 6 || radius > c.value) return null
  let turn = (Math.atan2(y, x) + Math.PI / 2) / TAU
  if (turn < 0) turn += 1
  for (const [key, arc] of targets) if (arc.end > arc.start && turn >= arc.start && turn < arc.end && visible.value.some((s) => s.key === key)) return key
  return undefined
}
function onRingMove(e: PointerEvent) {
  if (e.pointerType !== 'mouse') return
  const key = hit(e)
  if (key !== undefined && key !== preview.value) preview.value = key
}
function onRingClick(e: MouseEvent) {
  const key = hit(e)
  if (key) selected.value = selected.value === key ? null : key
}

// ── The list ──
const announcement = ref('')
function toggle(key: string) {
  const isHidden = hidden.value.has(key)
  // the last part on show stays
  if (!isHidden && visible.value.length <= 1) return
  const next = new Set(hidden.value)
  if (isHidden) next.delete(key)
  else next.add(key)
  hidden.value = next
  if (!isHidden && preview.value === key) preview.value = null
  const item = slices.value.find((s) => s.key === key)
  if (item) announcement.value = `${item.label} ${isHidden ? 'shown' : 'hidden'}. ${props.totalLabel} ${fmt(total.value)}.`
}
const rows: (HTMLButtonElement | null)[] = []
const setRow = (i: number, el: unknown) => (rows[i] = el instanceof HTMLButtonElement ? el : null)
function onRowEnter(e: PointerEvent, s: Slice) {
  if (e.pointerType === 'mouse') preview.value = hidden.value.has(s.key) ? null : s.key
}
function onRowFocus(e: FocusEvent, s: Slice) {
  if ((e.currentTarget as HTMLElement).matches(':focus-visible')) preview.value = hidden.value.has(s.key) ? null : s.key
}
function onRowBlur(e: FocusEvent) {
  const list = (e.currentTarget as HTMLElement).closest('ul')
  if (!(e.relatedTarget instanceof Node && list?.contains(e.relatedTarget))) preview.value = null
}
function onRowKey(e: KeyboardEvent, index: number) {
  if (e.key === 'Escape' && selected.value) {
    e.preventDefault()
    selected.value = null
    return
  }
  const n = slices.value.length
  const moves: Record<string, number> = { ArrowDown: index + 1, ArrowRight: index + 1, ArrowUp: index - 1, ArrowLeft: index - 1, Home: 0, End: n - 1 }
  const next = moves[e.key]
  if (next === undefined) return
  e.preventDefault()
  rows[(next + n) % n]?.focus()
}

// ── Words ──
const fmt = (v: number) => fmtValue(Math.round((Number(v) || 0) * 100) / 100, props.unit)
const shareText = (share: number) => (share > 0 && share < 0.01 ? '<1%' : `${Math.round(share * 100)}%`)
const describe = (s: Slice) => `${s.label}, ${fmt(s.value)}, ${shareText(s.value / (total.value || 1))}${s.members ? `. Includes ${s.members.map((m) => m.label).join(', ')}` : ''}`
const membersText = (s: Slice) => {
  const names = (s.members ?? []).map((m) => m.label)
  return names.length > 2 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` : names.join(' and ')
}
const readouts = computed(() => [
  { key: '__total', label: props.totalLabel, value: total.value, part: false },
  ...slices.value.map((s) => ({ key: s.key, label: s.label, value: s.value, part: true })),
])
const activeIndex = computed(() => Math.max(0, readouts.value.findIndex((r) => r.key === (current.value ?? '__total'))))
const summary = computed(() =>
  total.value ? `${props.label}. ${props.totalLabel} ${fmt(total.value)}. ${visible.value.map(describe).join('. ')}.` : `${props.label}. Nothing to show.`,
)
</script>

<template>
  <figure ref="wrap" class="m-0 flex h-full min-h-0 w-full gap-5" :class="wide ? 'flex-row items-center' : 'flex-col items-center gap-3'" :aria-label="label">
    <div class="relative shrink-0" :style="{ width: `${S}px`, height: `${S}px` }">
      <svg
        v-if="ready"
        ref="svgEl"
        :data-chart="chartId"
        xmlns="http://www.w3.org/2000/svg"
        :width="S"
        :height="S"
        :viewBox="`0 0 ${S} ${S}`"
        :font-family="font"
        class="block"
        aria-hidden="true"
        focusable="false"
        @pointermove="onRingMove"
        @pointerleave="preview = null"
        @click="onRingClick"
      >
        <circle v-if="!total" :cx="c" :cy="c" :r="(outer + inner) / 2" fill="none" :stroke="ink.track" :stroke-width="outer - inner" />
        <path
          v-for="p in paths"
          :key="p.key"
          :d="p.d"
          :fill="p.fill"
          :fill-opacity="p.fo"
          :transform="p.transform"
          :data-label="p.label"
          :data-value="p.value"
          class="seg"
          :opacity="current !== null && p.key !== current ? 0.35 : 1"
        />
      </svg>

      <!-- The middle: one readout per part plus the total, rolled like a drum -->
      <div class="pointer-events-none absolute inset-0 flex items-center justify-center" aria-hidden="true">
        <div class="drum" :style="{ width: `${Math.max(40, inner * 1.6)}px` }">
          <span v-for="(r, i) in readouts" :key="r.key" class="readout" :class="{ 'is-on': i === activeIndex }" :style="{ '--place': Math.sign(i - activeIndex) }">
            <span class="c-label">{{ r.label }}</span>
            <span class="c-value" :style="{ fontSize: `${fitSize(r.value)}px` }"><CountNumber :value="r.value" :format="fmt" /></span>
            <span class="c-meta">
              <template v-if="r.part"><CountNumber :value="total && !hidden.has(r.key) ? r.value / total : 0" :format="shareText" /> of the total</template>
              <template v-else>{{ centerLabel }}</template>
            </span>
          </span>
        </div>
      </div>
    </div>

    <ul
      v-if="slices.length"
      class="dn-legend m-0 list-none p-0"
      :class="wide ? 'min-w-0 flex-1 self-center' : 'w-full'"
      :style="{ maxHeight: wide ? `${H}px` : `${legendMax}px` }"
      :aria-label="`${label}, parts. Press a part to show or hide it`"
      @pointerleave="preview = null"
    >
      <li v-for="(s, i) in slices" :key="s.key">
        <button
          :ref="(el) => setRow(i, el)"
          type="button"
          class="dn-row"
          :class="{ 'is-on': s.key === current, 'is-off': hidden.has(s.key) }"
          :style="{ '--slice': s.color }"
          :aria-pressed="!hidden.has(s.key)"
          :aria-label="hidden.has(s.key) ? `${s.label}, hidden` : describe(s)"
          @click="toggle(s.key)"
          @pointerenter="(e) => onRowEnter(e, s)"
          @focus="(e) => onRowFocus(e, s)"
          @blur="onRowBlur"
          @keydown="(e) => onRowKey(e, i)"
        >
          <span class="dn-dot" aria-hidden="true" />
          <span class="min-w-0 flex-1">
            <span class="block truncate">{{ s.label }}</span>
            <span v-if="s.members" class="block truncate text-[11px] text-erp-muted">{{ membersText(s) }}</span>
          </span>
          <span class="dn-val" aria-hidden="true"><CountNumber :value="s.value" :format="fmt" /></span>
          <span class="dn-share" aria-hidden="true"><CountNumber :value="hidden.has(s.key) || !total ? 0 : s.value / total" :format="shareText" /></span>
        </button>
      </li>
    </ul>

    <p class="sr-only">{{ summary }}</p>
    <p class="sr-only" aria-live="polite">{{ announcement }}</p>
  </figure>
</template>

<style scoped>
.seg {
  transition: opacity 0.18s ease;
  cursor: pointer;
}
/* The middle readouts share one cell: the ones before the part picked wait above, the ones after it below. */
.drum {
  display: grid;
  text-align: center;
}
.readout {
  grid-area: 1 / 1;
  display: flex;
  min-width: 0;
  flex-direction: column;
  align-items: center;
  opacity: 0;
  transform: translateY(calc(var(--place) * 0.45em));
  transition:
    opacity 0.22s ease,
    transform 0.22s ease;
}
.readout.is-on {
  opacity: 1;
  transform: none;
  transition:
    opacity 0.4s cubic-bezier(0.2, 0.8, 0.2, 1),
    transform 0.4s cubic-bezier(0.2, 0.8, 0.2, 1);
}
.c-label,
.c-meta {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  line-height: 1.3;
  color: var(--erp-muted);
}
.c-value {
  font-family: var(--erp-font-display);
  font-weight: 600;
  line-height: 1.15;
  letter-spacing: -0.02em;
  font-variant-numeric: tabular-nums;
  color: var(--erp-text);
  white-space: nowrap;
}
.dn-legend {
  overflow-y: auto;
  scrollbar-width: thin;
}
.dn-row {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  padding: 5px 8px;
  text-align: left;
  font: inherit;
  font-size: 13px;
  color: var(--erp-text-soft);
  cursor: pointer;
  transition:
    background-color 0.15s,
    color 0.15s;
}
.dn-row.is-on {
  background: var(--erp-hover-bg);
  color: var(--erp-text);
}
.dn-row.is-off {
  color: var(--erp-placeholder);
}
.dn-row:focus-visible {
  outline: 2px solid var(--erp-text);
  outline-offset: -2px;
}
.dn-dot {
  height: 10px;
  width: 10px;
  flex-shrink: 0;
  border-radius: 9999px;
  border: 2px solid var(--slice);
  background: var(--slice);
  transition: background-color 0.15s;
}
.dn-row.is-off .dn-dot {
  background: transparent;
}
.dn-val {
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--erp-text);
  white-space: nowrap;
}
.dn-share {
  width: 2.5rem;
  text-align: right;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--erp-muted);
}
.dn-row.is-off .dn-val,
.dn-row.is-off .dn-share {
  color: var(--erp-placeholder);
}
@media (prefers-reduced-motion: reduce) {
  .seg,
  .readout,
  .readout.is-on,
  .dn-row,
  .dn-dot {
    transition: none;
  }
}
</style>
