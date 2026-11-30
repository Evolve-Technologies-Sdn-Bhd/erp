<script setup lang="ts">
import { computed, ref } from 'vue'
import Menu from 'primevue/menu'
import { useToast } from 'primevue/usetoast'
import { ChartArea, ChartBar, ChartColumn, ChartLine, ChartPie, Check, ChevronDown, Ellipsis, FileSpreadsheet, Gauge, GripVertical, Hash, Image, Info, Table2, X } from '@lucide/vue'
import type { BoardCard, ChartView as View } from '@/api/boards'
import IndicatorBody from '@/components/erp/IndicatorBody.vue'
import { useTheme } from '@/composables/useTheme'
import { formatMonthYear } from '@/utils/format'
import ChartView from './ChartView.vue'
import { chartCsv, chartPng } from './exportChart'

/**
 * A card on a grid board (MES ChartCard): its header is the handle for moving it and the corner for resizing it. A
 * chart can be drawn the ways its module offers (bar, line, donut …), the person's pick saved with the board; tables
 * and lists show as they are.
 */
const props = defineProps<{ card: BoardCard; view?: View; editable: boolean }>()
const emit = defineEmits<{ view: [view: View]; remove: [] }>()
const toast = useToast()
const { theme } = useTheme()

interface ViewInfo {
  label: string
  icon: typeof Hash
}
const VIEWS: Record<View, ViewInfo> = {
  bar: { label: 'Bar', icon: ChartColumn },
  hbar: { label: 'Horizontal bar', icon: ChartBar },
  line: { label: 'Line', icon: ChartLine },
  area: { label: 'Area', icon: ChartArea },
  donut: { label: 'Donut', icon: ChartPie },
  gauge: { label: 'Gauge', icon: Gauge },
  number: { label: 'Number', icon: Hash },
  table: { label: 'Table', icon: Table2 },
}

const chartId = computed(() => `chart-${props.card.key.replace(/\./g, '-')}`)
const shown = computed<View>(() => (props.view && props.card.views.includes(props.view) ? props.view : (props.card.views[0] ?? 'bar')))
const chart = computed(() => (props.card.data?.kind === 'chart' ? props.card.data : null))
const meta = computed(() => [props.card.month ? formatMonthYear(props.card.month) : '', props.card.description].filter(Boolean).join(' · '))
const isEmpty = computed(() => {
  const d = props.card.data
  if (!d) return false
  if (d.kind === 'table') return d.rows.length === 0
  if (d.kind === 'list') return d.items.length === 0
  if (d.kind === 'bars') return d.rows.length === 0
  if (d.kind === 'columns') return d.points.every((p) => Number(p.value) === 0)
  return false
})

type MenuRef = InstanceType<typeof Menu> | null
const viewMenu = ref<MenuRef>(null)
const moreMenu = ref<MenuRef>(null)
function setMenu(key: 'view' | 'more', el: unknown) {
  const menu = (el as MenuRef) ?? null
  if (key === 'view') viewMenu.value = menu
  else moreMenu.value = menu
}
const viewItems = computed(() =>
  props.card.views.map((v) => ({ label: VIEWS[v].label, lucide: VIEWS[v].icon, on: v === shown.value, command: () => emit('view', v) })),
)
const drawn = computed(() => chart.value && shown.value !== 'table' && shown.value !== 'number')

const menus = computed(() => [
  { key: 'view' as const, items: viewItems.value },
  { key: 'more' as const, items: moreItems.value },
])

async function savePng() {
  try {
    await chartPng(chartId.value, props.card.title, meta.value, theme.value === 'dark')
  } catch (e) {
    toast.add({ severity: 'warn', summary: 'Download failed', detail: e instanceof Error ? e.message : 'Try again once the chart has loaded.', life: 4000 })
  }
}
const moreItems = computed(() => [
  ...(chart.value
    ? [
        ...(drawn.value ? [{ label: 'Download picture (PNG)', lucide: Image, command: () => void savePng() }] : []),
        { label: 'Download numbers (CSV)', lucide: FileSpreadsheet, command: () => chartCsv(props.card) },
      ]
    : []),
  ...(props.editable ? [{ separator: true }, { label: 'Remove from dashboard', lucide: X, command: () => emit('remove') }] : []),
])
</script>

<template>
  <article class="ch-card group/c flex h-full min-h-0 flex-col" :aria-label="card.title">
    <header class="relative mb-3 flex items-start gap-2" :class="{ 'chart-drag cursor-grab active:cursor-grabbing': editable }">
      <GripVertical
        v-if="editable"
        :size="14"
        class="absolute top-0.5 -left-3.5 text-erp-placeholder opacity-0 transition-opacity group-hover/c:opacity-100"
        aria-hidden="true"
      />
      <div class="min-w-0 flex-1">
        <h3 class="m-0 flex items-center gap-1 text-[15px] leading-snug font-semibold tracking-[-0.01em] text-erp-text">
          <span class="truncate">{{ card.title }}</span>
          <Info :size="13" class="shrink-0 text-erp-placeholder" :title="card.description" aria-hidden="true" />
        </h3>
        <p class="m-0 mt-0.5 truncate text-xs text-erp-muted" :title="meta">{{ meta }}</p>
      </div>
      <div class="no-drag flex shrink-0 items-center gap-1.5">
        <RouterLink v-if="card.link" :to="card.link.to" class="ch-pill">{{ card.link.label }}</RouterLink>
        <button
          v-if="chart && card.views.length > 1"
          type="button"
          class="ch-pill"
          aria-haspopup="true"
          :aria-label="`Chart type: ${VIEWS[shown].label}. Change it`"
          @click="viewMenu?.toggle($event)"
        >
          <component :is="VIEWS[shown].icon" :size="14" aria-hidden="true" />
          <ChevronDown :size="13" class="opacity-60" aria-hidden="true" />
        </button>
        <button v-if="moreItems.length" type="button" class="ch-round" aria-haspopup="true" :aria-label="`Options for ${card.title}`" @click="moreMenu?.toggle($event)">
          <Ellipsis :size="15" aria-hidden="true" />
        </button>
      </div>
    </header>

    <div class="no-drag min-h-0 flex-1">
      <p v-if="card.failed" class="m-0 text-[13px] text-note-error-text">{{ card.failed }}</p>
      <ChartView v-else-if="chart" :data="chart" :view="shown" :title="card.title" :chart-id="chartId">
        <template #empty>{{ card.empty }}</template>
      </ChartView>
      <p v-else-if="!card.data || isEmpty" class="m-0 text-[13px] text-erp-muted">{{ card.empty }}</p>
      <div v-else-if="card.data.kind !== 'chart'" class="h-full overflow-auto [scrollbar-width:thin]">
        <IndicatorBody :data="card.data" :title="card.title" />
      </div>
    </div>

    <p v-if="card.note && !card.failed" class="m-0 mt-2 line-clamp-2 text-xs text-erp-muted" :title="card.note">{{ card.note }}</p>

    <Menu v-for="m in menus" :key="m.key" :ref="(el) => setMenu(m.key, el)" :model="m.items" popup append-to="body">
      <template #item="{ item, props: p }">
        <a v-bind="p.action" class="flex items-center gap-2.5">
          <component :is="item.lucide" v-if="item.lucide" :size="15" class="text-erp-muted" aria-hidden="true" />
          <span class="grow">{{ item.label }}</span>
          <Check v-if="item.on" :size="14" class="text-mod-primary" aria-hidden="true" />
        </a>
      </template>
    </Menu>
  </article>
</template>

<style scoped>
/* After the MES chart card: white, softly rounded, a hairline border, and a lift on hover. */
.ch-card {
  position: relative;
  container-type: inline-size;
  border-radius: 1.25rem;
  border: 1px solid var(--erp-border);
  background: var(--erp-card);
  padding: 16px 18px 16px 20px;
  box-shadow: var(--erp-card-shadow);
  transition:
    border-color 0.15s,
    box-shadow 0.2s;
}
.ch-card:hover {
  border-color: var(--erp-input-border-strong);
  box-shadow:
    0 1px 2px rgb(15 23 42 / 0.04),
    0 12px 28px -16px rgb(15 23 42 / 0.16);
}
.ch-pill,
.ch-round {
  display: inline-flex;
  height: 30px;
  align-items: center;
  justify-content: center;
  gap: 4px;
  border-radius: 9999px;
  border: 1px solid var(--erp-border);
  background: var(--erp-card);
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  color: var(--erp-text-soft);
  text-decoration: none;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color 0.15s,
    border-color 0.15s,
    color 0.15s;
}
.ch-pill {
  padding: 0 10px;
}
.ch-round {
  width: 30px;
  flex-shrink: 0;
  color: var(--erp-muted);
}
.ch-pill:hover,
.ch-round:hover {
  border-color: var(--erp-input-border-strong);
  background: var(--erp-hover-bg);
  color: var(--erp-text);
}
.ch-pill:focus-visible,
.ch-round:focus-visible {
  outline: 2px solid var(--mod-primary);
  outline-offset: 1px;
}
/* A narrow card keeps the chart-type switch and drops the link. */
@container (max-width: 22rem) {
  a.ch-pill {
    display: none;
  }
}
</style>
