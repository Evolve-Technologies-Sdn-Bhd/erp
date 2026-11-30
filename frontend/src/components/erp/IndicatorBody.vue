<script setup lang="ts">
import { computed } from 'vue'
import type { IndicatorData, IndicatorUnit } from '@/api/boards'
import MoneyText from '@/components/erp/MoneyText.vue'
import StatusChip from '@/components/erp/StatusChip.vue'
import { formatMoney, formatMonthName, formatQty } from '@/utils/format'

/**
 * What a home dashboard card shows when it is not a chart: a table, a list, horizontal bars or monthly columns, drawn
 * with plain HTML. Shared by the card on the column board (IndicatorCard) and the card on the grid board (ChartCard).
 */
const props = defineProps<{ data: Exclude<IndicatorData, { kind: 'chart' }>; title: string }>()

/** How the bar and column values read. */
const unit = computed<IndicatorUnit>(() => ('unit' in props.data ? props.data.unit : 'count'))

/** Values as people read them: "RM 25,872", "7", "230". */
function show(value: string, unit: IndicatorUnit, short = false): string {
  if (unit === 'money') return `RM ${formatMoney(value, short ? 0 : 2)}`
  if (unit === 'qty') return formatQty(value)
  return value
}

// Bar lengths and column heights are display only; the numbers shown come from the server as they are.
const barRows = computed(() => {
  const d = props.data
  if (d.kind !== 'bars') return []
  const max = Math.max(...d.rows.map((r) => Number(r.value)), 0)
  return d.rows.map((r) => ({ ...r, width: max > 0 ? (Number(r.value) / max) * 100 : 0 }))
})
const columns = computed(() => {
  const d = props.data
  if (d.kind !== 'columns') return []
  const max = Math.max(...d.points.map((p) => Number(p.value)), 0)
  return d.points.map((p) => ({ ...p, height: max > 0 ? (Number(p.value) / max) * 100 : 0, label: formatMonthName(p.month).slice(0, 3) }))
})

const TONE: Record<string, string> = { primary: 'bg-mod-primary', muted: 'bg-mod-side', warning: 'bg-attention', danger: 'bg-note-error-text' }

/** "42 left · SO-0035 needs 18, …": the figure before the first " · " stands out, the rest is the detail. */
function asideParts(aside: string): { figure: string; detail: string } {
  const at = aside.indexOf(' · ')
  return at < 0 ? { figure: aside, detail: '' } : { figure: aside.slice(0, at), detail: aside.slice(at + 3) }
}
</script>

<template>
    <!-- Table -->
    <div v-if="data.kind === 'table'" class="overflow-x-auto">
      <table class="erp-table">
        <thead>
          <tr>
            <th v-for="c in data.columns" :key="c.key" :class="{ num: c.num }">{{ c.label }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="r in data.rows" :key="r.id">
            <td v-for="c in data.columns" :key="c.key" :class="{ num: c.num }">
              <template v-if="r.cells[c.key]">
                <RouterLink v-if="r.cells[c.key]!.to" :to="r.cells[c.key]!.to!" class="erp-link whitespace-nowrap" :class="{ 'font-semibold': r.cells[c.key]!.strong }">{{ r.cells[c.key]!.text }}</RouterLink>
                <MoneyText v-else-if="r.cells[c.key]!.money !== undefined" :value="r.cells[c.key]!.money!" />
                <span v-else-if="r.cells[c.key]!.progress" class="erp-num">{{ formatQty(r.cells[c.key]!.progress!.done) }} / {{ formatQty(r.cells[c.key]!.progress!.of) }}</span>
                <StatusChip v-else-if="r.cells[c.key]!.chip" :status="r.cells[c.key]!.chip!.status" :label="r.cells[c.key]!.chip!.label" :group="r.cells[c.key]!.chip!.group" />
                <span v-else :class="{ 'font-semibold whitespace-nowrap': r.cells[c.key]!.strong }">{{ r.cells[c.key]!.text }}</span>
              </template>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- List: rows sunk into the card; the figure as an amber chip, the detail quiet under the title -->
    <div v-else-if="data.kind === 'list'" class="flex flex-col gap-1.5">
      <component
        :is="i.to ? 'RouterLink' : 'div'"
        v-for="i in data.items"
        :key="i.id"
        :to="i.to"
        class="ic-row flex flex-col gap-1 rounded-xl px-3.5 py-2.5 text-[13px] text-erp-text no-underline transition-colors"
      >
        <span class="flex items-center justify-between gap-3">
          <span class="min-w-0 font-semibold break-words">{{ i.title }}</span>
          <span v-if="i.aside" class="ic-figure shrink-0">{{ asideParts(i.aside).figure }}</span>
          <StatusChip v-if="i.chip" :status="i.chip.status" :label="i.chip.label" :group="i.chip.group" />
        </span>
        <span v-if="i.sub" class="text-xs text-erp-muted">{{ i.sub }}</span>
        <span v-if="i.aside && asideParts(i.aside).detail" class="line-clamp-2 text-xs text-erp-muted" :title="asideParts(i.aside).detail">{{ asideParts(i.aside).detail }}</span>
      </component>
    </div>

    <!-- Horizontal bars -->
    <div v-else-if="data.kind === 'bars'" class="flex flex-col gap-2.5 text-xs">
      <component
        :is="r.to ? 'RouterLink' : 'div'"
        v-for="r in barRows"
        :key="r.key"
        :to="r.to"
        class="flex items-center gap-2.5 text-erp-text"
        :class="{ 'rounded-md hover:bg-erp-head': r.to }"
      >
        <span class="flex w-[140px] shrink-0 flex-col">
          <span class="truncate" :title="r.label">{{ r.label }}</span>
          <span v-if="r.sub" class="truncate text-[11px] text-erp-muted">{{ r.sub }}</span>
        </span>
        <div class="h-2 grow rounded-full bg-erp-track">
          <div class="h-2 rounded-full" :class="TONE[r.tone ?? 'primary']" :style="{ width: `${r.width}%` }" />
        </div>
        <span class="w-[84px] shrink-0 text-right erp-num">{{ show(r.value, unit, true) }}</span>
      </component>
    </div>

    <!-- Monthly columns -->
    <div
      v-else-if="data.kind === 'columns'"
      class="flex gap-3 pt-6"
      role="img"
        :aria-label="`${title}: ${columns.map((c) => `${c.label} ${show(c.value, unit)}`).join(', ')}`"
    >
      <div v-for="c in columns" :key="c.month" class="flex min-w-0 flex-1 flex-col items-center gap-1.5">
        <div class="relative h-[140px] w-full border-b border-erp-border">
          <div
            class="absolute bottom-0 left-1/2 w-full max-w-[40px] -translate-x-1/2 rounded-t-lg bg-mod-primary transition-[filter] hover:brightness-110"
            :style="{ height: `${Math.max(c.height, Number(c.value) ? 2 : 0)}%` }"
          />
          <span
            v-if="Number(c.value)"
            class="absolute right-0 left-0 text-center text-[11px] whitespace-nowrap text-erp-muted erp-num"
            :style="{ bottom: `calc(${Math.max(c.height, 2)}% + 4px)` }"
          >
            {{ show(c.value, unit, true).replace('RM ', '') }}
          </span>
        </div>
        <span class="text-[11px] text-erp-muted">{{ c.label }}</span>
      </div>
    </div>

</template>

<style scoped>
.ic-row {
  background: var(--erp-inset);
}
a.ic-row:hover {
  background: var(--mod-light);
}
.ic-figure {
  display: inline-flex;
  align-items: center;
  height: 22px;
  padding: 0 8px;
  border: 1px solid var(--chip-pending-border);
  border-radius: 999px;
  background: var(--chip-pending-bg);
  color: var(--chip-pending-text);
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
</style>
