<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ArrowDown, ArrowUp, Minus } from '@lucide/vue'
import type { ChartData, ChartView } from '@/api/boards'
import { useTheme } from '@/composables/useTheme'
import BarList from './BarList.vue'
import CartesianChart from './CartesianChart.vue'
import { OTHER, TONE_COLOR, categorical, inkOf, moduleColor, themeStops } from './chartKit'
import DonutChart from './DonutChart.vue'
import { changeOf, fmtBare, fmtValue, monthLabel } from './format'
import GaugeChart from './GaugeChart.vue'
import RollingNumber from './RollingNumber.vue'
import type { Reading, SeriesDef } from './types'

/**
 * One chart's picture (MES WidgetView), drawn to fill the space it is given, the way the person picked. A headline
 * leads and follows the pointer across the chart; the legend shows and hides series. Numbers come from the server as
 * strings: they become numbers only to be drawn, and the headline total is the server's.
 */
/** `bare`: no headline figure, where the page around it already shows the totals (a report). */
const props = defineProps<{ data: ChartData; view: ChartView; title: string; chartId: string; bare?: boolean }>()
const router = useRouter()

// ── Size: what the card has room for ──
const box = ref<HTMLElement>()
const boxSize = reactive({ w: 0, h: 0 })
let observer: ResizeObserver | undefined
onMounted(() => {
  if (typeof ResizeObserver === 'undefined' || !box.value) return Object.assign(boxSize, { w: 600, h: 320 })
  observer = new ResizeObserver(([e]) => e && Object.assign(boxSize, { w: e.contentRect.width, h: e.contentRect.height }))
  observer.observe(box.value)
})
onBeforeUnmount(() => observer?.disconnect())

// ── Colour: the module's, or the categorical order for several series and parts ──
const { theme } = useTheme()
const dark = computed(() => theme.value === 'dark')
const ink = computed(() => inkOf(dark.value))
const base = ref('#2a78d6')
onMounted(() => (base.value = moduleColor(box.value)))
watch(dark, () => (base.value = moduleColor(box.value)))

// ── The numbers ──
const unit = computed(() => props.data.unit)
const categories = computed(() => props.data.categories.map((c) => (props.data.dateAxis ? monthLabel(c) : c)))
const many = computed(() => props.data.series.length > 1)
const defs = computed<SeriesDef[]>(() => {
  const shades = categorical(props.data.series.length, dark.value)
  return props.data.series.map((s, i) => ({
    key: `s${i}`,
    name: s.name,
    data: s.data.map(Number),
    stops: many.value ? [s.name === OTHER ? ink.value.other : shades[i]!] : themeStops(base.value, dark.value),
  }))
})
const partColors = computed(() => {
  const shades = categorical(props.data.categories.length, dark.value)
  const tones = props.data.tones
  const meaning = TONE_COLOR[dark.value ? 'dark' : 'light']
  return props.data.categories.map((c, i) => (tones?.[i] ? meaning[tones[i]!] : c === OTHER ? ink.value.other : shades[i]!))
})
const isEmpty = computed(() => {
  if (props.view === 'gauge' || props.view === 'number') return false
  return !props.data.categories.length || !props.data.series.some((s) => s.data.some((v) => Number(v) !== 0))
})
const change = computed(() => changeOf(props.data.total, props.data.previous, props.data.better))
const phrase = computed(() => (props.data.compareText ? `vs ${props.data.compareText}` : ''))
const axisName = computed(() => (props.data.dateAxis ? 'month' : 'name'))
const arrowFor = (dir: 'up' | 'down' | 'flat') => (dir === 'up' ? ArrowUp : dir === 'down' ? ArrowDown : Minus)

/** The table view: one row per category, a column per series, and a total when there are several. */
const grid = computed(() => {
  const d = props.data
  const headers = [d.dateAxis ? 'Month' : '', ...d.series.map((s) => s.name), ...(many.value ? ['Total'] : [])]
  const rows = d.categories.map((c, i) => {
    const vals = d.series.map((s) => s.data[i] ?? '0')
    const sum = vals.reduce((t, v) => t + Number(v), 0)
    return { key: c, label: d.dateAxis ? monthLabel(c, true) : c, link: d.links?.[i] ?? null, cells: [...vals, ...(many.value ? [String(Math.round(sum * 100) / 100)] : [])] }
  })
  return { headers, rows }
})

// ── Showing and hiding series from the legend ──
const hidden = reactive(new Set<string>())
function toggleSeries(key: string) {
  if (hidden.has(key)) hidden.delete(key)
  // keep at least one series on show
  else if (defs.value.filter((s) => !hidden.has(s.key)).length > 1) hidden.add(key)
}
const hiddenList = computed(() => [...hidden])
watch(
  () => defs.value.map((s) => s.name).join('|'),
  () => hidden.clear(),
)

// ── The headline: the period's total, or the point under the pointer ──
const showHeadline = computed(() => !props.bare && ['bar', 'hbar', 'line', 'area'].includes(props.view) && boxSize.h >= (props.view === 'hbar' ? 230 : 210) && boxSize.w >= 220)
const reading = ref<Reading | null>(null)
watch(
  () => props.data,
  () => (reading.value = null),
)
const kindText = computed(() => (reading.value ? (props.data.dateAxis ? monthLabel(props.data.categories[reading.value.index] ?? '', true) : reading.value.label) : props.data.measure))
const headText = computed(() => (reading.value ? fmtBare(reading.value.value, unit.value) : fmtBare(props.data.total, unit.value)))
const dir = ref(1)
watch(
  () => reading.value?.value ?? Number(props.data.total),
  (v, old) => (dir.value = v >= (old ?? 0) ? 1 : -1),
)
const pointChange = computed(() => {
  const r = reading.value
  if (!r || r.mean === null) return null
  const diff = Math.round((r.value - r.mean) * 100) / 100
  const better = props.data.better
  return {
    dir: diff > 0 ? 'up' : diff < 0 ? 'down' : 'flat',
    tone: !diff || !better ? 'neutral' : (diff > 0) === (better === 'up') ? 'good' : 'bad',
    text: diff ? `${Math.abs(Math.round((diff / (r.mean || 1)) * 1000) / 10)}%` : 'Same',
  } as const
})
const pointPhrase = computed(() => {
  const r = reading.value
  if (!r) return ''
  if (r.mean !== null) return `vs the average, ${fmtValue(Math.round(r.mean * 100) / 100, unit.value)}`
  return many.value ? 'in all' : ''
})
const open = (to: string) => void router.push(to)
const shareOf = (v: string) => {
  const t = Number(props.data.total)
  return t ? `${Math.round((Number(v) / t) * 100)}%` : ''
}
</script>

<template>
  <div ref="box" class="relative flex h-full min-h-0 w-full flex-col">
    <!-- A number: the total, and how it moved against the period before -->
    <div v-if="view === 'number'" class="flex flex-1 flex-col justify-center">
      <p class="cv-big m-0">
        <span v-if="unit === 'money'" class="cv-unit mr-1">RM</span><RollingNumber :text="fmtBare(data.total, unit)" :dir="dir" />
      </p>
      <p v-if="change" class="mt-2.5 mb-0 flex flex-wrap items-center gap-x-2 gap-y-1">
        <span class="cv-chg" :class="`is-${change.tone}`"><component :is="arrowFor(change.dir)" :size="12" :stroke-width="2.75" aria-hidden="true" />{{ change.text }}</span>
        <span class="text-xs text-erp-muted">{{ phrase }}</span>
      </p>
      <p v-if="data.target" class="mt-1.5 mb-0 text-xs text-erp-muted">Target {{ fmtValue(data.target, unit) }} · {{ Math.round((Number(data.total) / Number(data.target)) * 100) }}% reached</p>
    </div>

    <!-- A gauge: the total against its target -->
    <div v-else-if="view === 'gauge'" class="min-h-0 flex-1">
      <GaugeChart
        :total="Number(data.total)"
        :previous="data.previous == null ? null : Number(data.previous)"
        :target="data.target == null ? null : Number(data.target)"
        :change="change"
        :compare-text="data.compareText"
        :better="data.better"
        :stops="themeStops(base, dark)"
        :measure-label="data.measure"
        now-label="This month"
        :unit="unit"
        :ink="ink"
        :dark="dark"
        :chart-id="chartId"
      />
    </div>

    <div v-else-if="isEmpty" class="flex flex-1 items-center justify-center px-6 text-center text-[13px] text-erp-muted">
      <slot name="empty">Nothing to show yet.</slot>
    </div>

    <!-- A table: one row per category, one column per series -->
    <div v-else-if="view === 'table'" class="-mx-1 min-h-0 flex-1 overflow-auto [scrollbar-width:thin]">
      <table class="cv-table w-full">
        <thead>
          <tr>
            <th v-for="(h, i) in grid.headers" :key="`${h}${i}`" scope="col" :class="{ num: i > 0 }">{{ h }}</th>
            <th v-if="!many && !data.dateAxis" scope="col" class="num">Share</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in grid.rows" :key="row.key">
            <td class="cv-name">
              <RouterLink v-if="row.link" :to="row.link" class="erp-link">{{ row.label }}</RouterLink>
              <template v-else>{{ row.label }}</template>
            </td>
            <td v-for="(v, i) in row.cells" :key="i" class="num">{{ fmtValue(v, unit) }}</td>
            <td v-if="!many && !data.dateAxis" class="num text-erp-muted">{{ shareOf(row.cells[0] ?? '0') }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <template v-else>
      <!-- The headline: the period's total, or the point under the pointer -->
      <div v-if="showHeadline" class="mb-2.5 min-w-0">
        <p class="cv-swap m-0 text-xs text-erp-muted">
          <Transition name="cv-swap"><span :key="kindText" class="block truncate">{{ kindText }}</span></Transition>
        </p>
        <div class="mt-1 flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
          <p class="cv-head m-0 whitespace-nowrap">
            <span v-if="unit === 'money'" class="cv-unit mr-1">RM</span><RollingNumber :text="headText" :dir="dir" />
          </p>
          <span class="cv-swap min-w-0 text-xs text-erp-muted">
            <Transition name="cv-swap">
              <span v-if="reading" :key="`r${reading.index}`" class="flex min-w-0 items-center gap-2">
                <span v-if="pointChange" class="cv-chg" :class="`is-${pointChange.tone}`"
                  ><component :is="arrowFor(pointChange.dir)" :size="12" :stroke-width="2.75" aria-hidden="true" />{{ pointChange.text }}</span
                >
                <span class="truncate">{{ pointPhrase }}</span>
              </span>
              <span v-else key="rest" class="flex min-w-0 items-center gap-2">
                <span v-if="change" class="cv-chg" :class="`is-${change.tone}`"><component :is="arrowFor(change.dir)" :size="12" :stroke-width="2.75" aria-hidden="true" />{{ change.text }}</span>
                <span v-if="change" class="truncate">{{ phrase }}</span>
              </span>
            </Transition>
          </span>
        </div>
      </div>

      <!-- Several series: a legend that hides and shows them -->
      <div v-if="view !== 'donut' && defs.length > 1" class="mb-1.5 flex flex-wrap gap-1" role="group" aria-label="Series">
        <button v-for="s in defs" :key="s.key" type="button" class="cv-legend" :aria-pressed="!hidden.has(s.key)" @click="toggleSeries(s.key)">
          <span class="cv-swatch" :style="{ background: s.stops[0] }" aria-hidden="true" />{{ s.name }}
        </button>
      </div>

      <div class="min-h-0 flex-1">
        <CartesianChart
          v-if="view === 'bar' || view === 'line' || view === 'area'"
          :type="view"
          :categories="categories"
          :series="defs"
          :hidden="hiddenList"
          :stacked="!!data.stacked"
          :average="!!data.average"
          :date-axis="!!data.dateAxis"
          :unit="unit"
          :label="title"
          :axis-name="axisName"
          :ink="ink"
          :chart-id="chartId"
          :show-tip="!showHeadline || many"
          @hover="(r) => (reading = r)"
        />
        <BarList
          v-else-if="view === 'hbar'"
          :categories="categories"
          :series="defs"
          :hidden="hiddenList"
          :stacked="!!data.stacked"
          :unit="unit"
          :label="title"
          :axis-name="axisName"
          :ink="ink"
          :chart-id="chartId"
          :show-tip="!showHeadline || many"
          :links="data.links ?? []"
          @hover="(r) => (reading = r)"
          @open="open"
        />
        <DonutChart
          v-else
          :categories="categories"
          :values="(data.series[0]?.data ?? []).map(Number)"
          :colors="partColors"
          :other-color="ink.other"
          :unit="unit"
          :center-label="data.measure"
          :label="title"
          :ink="ink"
          :chart-id="chartId"
        />
      </div>
    </template>
  </div>
</template>

<style scoped>
.cv-head,
.cv-big {
  font-family: var(--erp-font-display);
  font-weight: 600;
  letter-spacing: -0.03em;
  font-variant-numeric: tabular-nums;
  color: var(--erp-text);
  line-height: 1;
}
.cv-head {
  font-size: 1.625rem;
}
.cv-big {
  font-size: 2.25rem;
}
.cv-unit {
  font-size: 0.5em;
  font-weight: 500;
  letter-spacing: 0;
  color: var(--erp-muted);
}
/* The change against the period before: green is good news, red bad, grey where no direction is better. */
.cv-chg {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: 3px;
  border-radius: 9999px;
  padding: 2px 8px 2px 6px;
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.cv-chg.is-good {
  background: var(--chart-good-bg);
  color: var(--chart-good);
}
.cv-chg.is-bad {
  background: var(--chart-bad-bg);
  color: var(--chart-bad);
}
.cv-chg.is-neutral {
  background: var(--erp-muted-bg);
  color: var(--erp-text-soft);
}
/* Changed words rise from a soft blur and leave a little faster. */
.cv-swap {
  display: grid;
}
.cv-swap > * {
  grid-area: 1 / 1;
}
.cv-swap-enter-active {
  transition:
    opacity 0.4s cubic-bezier(0.2, 0.8, 0.2, 1),
    transform 0.4s cubic-bezier(0.2, 0.8, 0.2, 1),
    filter 0.4s;
}
.cv-swap-leave-active {
  transition:
    opacity 0.18s ease,
    filter 0.18s;
}
.cv-swap-enter-from {
  opacity: 0;
  transform: translateY(0.3em);
  filter: blur(2px);
}
.cv-swap-leave-to {
  opacity: 0;
  filter: blur(1px);
}
/* Legend entries are switches. */
.cv-legend {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 0;
  border-radius: 9999px;
  background: transparent;
  padding: 2px 8px;
  font: inherit;
  font-size: 12px;
  color: var(--erp-subtle);
  cursor: pointer;
  transition:
    background-color 0.15s,
    color 0.15s,
    opacity 0.15s;
}
.cv-legend:hover {
  background: var(--erp-muted-bg);
  color: var(--erp-text);
}
.cv-legend[aria-pressed='false'] {
  opacity: 0.45;
}
.cv-swatch {
  height: 8px;
  width: 14px;
  border-radius: 9999px;
}
.cv-table {
  border-collapse: collapse;
  font-size: 13px;
}
.cv-table th {
  position: sticky;
  top: 0;
  background: var(--erp-card);
  padding: 6px 8px;
  border-bottom: 1px solid var(--erp-border);
  text-align: left;
  font-size: 12px;
  font-weight: 500;
  color: var(--erp-muted);
}
.cv-table td {
  padding: 6px 8px;
  border-bottom: 1px dashed var(--erp-row-border);
}
.cv-table tr:last-child td {
  border-bottom: 0;
}
.cv-table .num {
  text-align: right;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.cv-table td.num {
  font-weight: 500;
  color: var(--erp-text);
}
.cv-name {
  max-width: 14rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--erp-text-soft);
}
@media (prefers-reduced-motion: reduce) {
  .cv-swap-enter-active,
  .cv-swap-leave-active {
    transition: opacity 0.12s;
  }
  .cv-swap-enter-from {
    transform: none;
    filter: none;
  }
}
</style>
