<script setup lang="ts">
import { computed, ref } from 'vue'
import { ChartBar, ChartColumn, ChartPie, Table2 } from '@lucide/vue'
import type { ChartData, ChartView as View } from '@/api/boards'
import ChartView from './ChartView.vue'

/**
 * A report's chart (U4, after the MES report charts): the rows a report already lists, drawn with the dashboard
 * charts, as ranked bars, columns, a donut or a table, picked above it. A row's `part` (invoiced within ordered) is
 * drawn stacked: the part, then the rest, so the whole bar is the row's value. The report's own cards carry its
 * totals, so the chart has no headline figure.
 */
const props = withDefaults(
  defineProps<{
    rows: { key: string; label: string; value: string; part?: string; sub?: string }[]
    unit?: 'money' | 'count'
    /** What the values are: "Ordered", "Balance due". */
    measure?: string
    /** What a row's part is: "Invoiced"; and what is left of the value: "Not invoiced yet". */
    partName?: string
    restName?: string
    empty?: string
    /** The ways it can be drawn; the first is how it starts. A donut is left out where parts are inside the values. */
    views?: View[]
    chartId: string
  }>(),
  { unit: 'money', measure: 'Value', partName: 'Of which', restName: 'The rest', empty: 'Nothing to show.', views: () => ['hbar', 'bar', 'donut', 'table'] },
)

const ICON = { hbar: ChartBar, bar: ChartColumn, donut: ChartPie, table: Table2 } as Partial<Record<View, typeof Table2>>
const LABEL: Partial<Record<View, string>> = { hbar: 'Bars', bar: 'Columns', donut: 'Donut', table: 'Table' }

const layered = computed(() => props.rows.some((r) => r.part !== undefined))
// A donut shows parts of one whole: not two series where one sits inside the other.
const offered = computed(() => props.views.filter((v) => ICON[v] && !(layered.value && v === 'donut')))
const view = ref<View>(offered.value[0] ?? 'hbar')

const data = computed<ChartData>(() => ({
  kind: 'chart',
  unit: props.unit,
  measure: props.measure,
  categories: props.rows.map((r) => r.label),
  // Drawing only: the rest is the value less its part, to stack under it; the report's table has the figures.
  series: layered.value
    ? [
        { name: props.partName, data: props.rows.map((r) => r.part ?? '0') },
        { name: props.restName, data: props.rows.map((r) => String(Math.max(0, Math.round((Number(r.value) - Number(r.part ?? 0)) * 100) / 100))) },
      ]
    : [{ name: props.measure, data: props.rows.map((r) => r.value) }],
  stacked: layered.value,
  total: '0',
}))
/** Room for the bars: a row each, or a fixed height for the others. */
const height = computed(() => (view.value === 'hbar' ? Math.max(160, props.rows.length * (layered.value ? 42 : 36) + 40) : view.value === 'table' ? Math.min(420, props.rows.length * 34 + 48) : 300))
</script>

<template>
  <p v-if="!rows.length" class="m-0 text-[13px] text-erp-muted">{{ empty }}</p>
  <div v-else class="flex flex-col gap-2">
    <div v-if="offered.length > 1" class="erp-tabs self-end erp-no-print" role="group" aria-label="Chart type">
      <button v-for="v in offered" :key="v" type="button" class="erp-tab" :class="{ on: view === v }" :aria-pressed="view === v" :title="LABEL[v]" @click="view = v">
        <component :is="ICON[v]" :size="14" aria-hidden="true" /><span class="sr-only">{{ LABEL[v] }}</span>
      </button>
    </div>
    <div :style="{ height: `${height}px` }">
      <ChartView :data="data" :view="view" :title="measure" :chart-id="chartId" bare />
    </div>
  </div>
</template>
