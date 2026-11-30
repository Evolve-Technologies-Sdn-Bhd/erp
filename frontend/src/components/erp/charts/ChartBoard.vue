<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { GridItem, GridLayout, type Layout } from 'grid-layout-plus'
import Dialog from 'primevue/dialog'
import { useConfirm } from 'primevue/useconfirm'
import { useToast } from 'primevue/usetoast'
import { ChartArea, ChartBar, ChartColumn, ChartLine, ChartPie, Gauge, Hash, List, Plus, Table2 } from '@lucide/vue'
import { boardsApi, type Board, type ChartView, type GridItem as Place, type IndicatorKind } from '@/api/boards'
import ChartCard from './ChartCard.vue'

/**
 * A module home's dashboard as a grid board (U4, after the Zora MES design; SRS RPT-035 to RPT-039): the module's
 * fixed KPI cards (slot), then the cards this person placed. A card is moved by its header and resized from its
 * corner; a chart's type is picked on the card. The layout is saved on the server, so it follows the person to any
 * computer. On a narrow screen the cards stack in reading order. Module-neutral.
 */
const props = defineProps<{ path: string; query?: Record<string, string> }>()
const toast = useToast()
const confirm = useConfirm()
const boards = boardsApi(props.path, () => props.query ?? {})

const COLS = 12
const ROW_H = 88
const GAP = 16

const board = ref<Board | null>(null)
const loading = ref(true)
const failed = ref(false)
const busy = ref(false)
const adding = ref(false)
/** The places on screen; saved after a pause once the person stops moving things. */
const layout = ref<Layout>([])
const views = ref<Record<string, ChartView | undefined>>({})

function take(b: Board) {
  board.value = b
  layout.value = b.items.map((p) => ({ i: p.key, x: p.x, y: p.y, w: p.w, h: p.h }))
  views.value = Object.fromEntries(b.items.map((p) => [p.key, p.view]))
  lastSaved = signature()
}

async function load() {
  loading.value = true
  failed.value = false
  try {
    take(await boards.get())
  } catch {
    failed.value = true
  } finally {
    loading.value = false
  }
}
onMounted(load)
// The top bar's branch: the same cards, recalculated for the branch chosen.
watch(
  () => JSON.stringify(props.query ?? {}),
  () => void load(),
)

const byKey = computed(() => new Map((board.value?.cards ?? []).map((c) => [c.key, c])))
const places = (): Place[] =>
  layout.value.map((l) => ({ key: String(l.i), x: l.x, y: l.y, w: l.w, h: l.h, ...(views.value[String(l.i)] && { view: views.value[String(l.i)] }) }))
const signature = () => JSON.stringify([...places()].sort((a, b) => a.key.localeCompare(b.key)))
const full = computed(() => Boolean(board.value && layout.value.length >= board.value.maxCards))

/** Saves every card's place and view; the answer comes back with every card calculated. */
let lastSaved = ''
async function save(next: Place[] = places()) {
  busy.value = true
  try {
    take(await boards.saveGrid(next))
  } catch {
    // The toast has said why; put the board back as it was saved.
    void load()
  } finally {
    busy.value = false
  }
}
let timer = 0
function onLayout() {
  if (signature() === lastSaved) return
  clearTimeout(timer)
  timer = window.setTimeout(() => {
    lastSaved = signature()
    quietSave()
  }, 600)
}
onBeforeUnmount(() => clearTimeout(timer))

/** A move or a new chart type: saved without redrawing the board, which already shows it. */
function quietSave() {
  if (board.value) board.value.isDefault = false
  void boards.saveGrid(places()).catch(() => void load())
}

function setView(key: string, view: ChartView) {
  views.value = { ...views.value, [key]: view }
  lastSaved = signature()
  quietSave()
}

async function add(key: string, title: string) {
  const c = board.value?.catalogue.find((x) => x.key === key)
  if (!c) return
  const bottom = Math.max(0, ...layout.value.map((l) => l.y + l.h))
  await save([...places(), { key, x: 0, y: bottom, w: c.size.w, h: c.size.h }])
  toast.add({ severity: 'success', summary: `${title} added`, detail: 'It is at the bottom of your dashboard.', life: 2500 })
}

function remove(key: string) {
  void save(places().filter((p) => p.key !== key))
}

function clearAll() {
  confirm.require({
    header: 'Clear your dashboard?',
    message: 'Every chart is taken off. The cards at the top stay, and you can put the default charts back at any time.',
    acceptLabel: 'Clear',
    rejectLabel: 'Keep them',
    acceptClass: 'p-button-danger',
    accept: () => void save([]),
  })
}

async function reset() {
  busy.value = true
  try {
    take(await boards.reset())
    toast.add({ severity: 'success', summary: 'Default charts back', life: 2500 })
  } finally {
    busy.value = false
  }
}

// ── Narrow screens: one column, in reading order, without dragging ──
const narrow = ref(false)
let mq: MediaQueryList | undefined
const onMq = () => (narrow.value = Boolean(mq?.matches))
onMounted(() => {
  mq = window.matchMedia('(max-width: 1023px)')
  onMq()
  mq.addEventListener('change', onMq)
})
onBeforeUnmount(() => mq?.removeEventListener('change', onMq))
const ordered = computed(() => [...layout.value].sort((a, b) => a.y - b.y || a.x - b.x))

const KIND: Record<IndicatorKind, typeof Table2> = { table: Table2, list: List, bars: ChartBar, columns: ChartColumn, chart: ChartColumn }
const VIEW_ICON: Record<ChartView, typeof Table2> = { bar: ChartColumn, hbar: ChartBar, line: ChartLine, area: ChartArea, donut: ChartPie, gauge: Gauge, number: Hash, table: Table2 }
const iconOf = (c: { kind: IndicatorKind; views: ChartView[] }) => (c.kind === 'chart' && c.views[0] ? VIEW_ICON[c.views[0]] : KIND[c.kind])
</script>

<template>
  <!-- Dashboard toolbar -->
  <div data-tour="dashboard" class="erp-ink flex min-h-11 flex-wrap items-end justify-between gap-3">
    <div class="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
      <h2 class="erp-display m-0 text-xl font-semibold tracking-[-0.02em]">Dashboard</h2>
      <span v-if="board" class="text-xs text-erp-muted">{{ board.isDefault ? 'Default charts' : 'Your charts · saved to your account' }}</span>
      <slot name="scope" />
    </div>
    <div class="flex items-center gap-2">
      <span v-if="board && !narrow" class="hidden text-xs text-erp-muted xl:inline">Drag a card by its title to move it, or by its corner to resize it.</span>
      <button v-if="board && !board.isDefault" type="button" data-tour="dash:reset" class="erp-btn erp-btn-secondary" :disabled="busy" @click="reset">Put back the default charts</button>
      <button type="button" data-tour="dashboard:add-chart" class="erp-btn erp-btn-add" :disabled="!board" @click="adding = true"><Plus :size="14" :stroke-width="2.5" aria-hidden="true" />Add chart</button>
      <button type="button" class="erp-btn erp-btn-danger" :disabled="!board || !layout.length || busy" @click="clearAll">Clear</button>
    </div>
  </div>

  <!-- The module's headline numbers, always shown -->
  <slot name="kpis" />

  <div v-if="failed" class="erp-card flex items-center justify-between px-5 py-4 text-[13px]">
    <span>The charts could not be loaded.</span>
    <button type="button" class="erp-btn erp-btn-secondary" @click="load">Try again</button>
  </div>

  <div v-else-if="loading" class="cb-skeleton grid grid-cols-3 gap-4" aria-hidden="true">
    <div v-for="i in 3" :key="i" class="erp-card h-[280px] animate-pulse" />
  </div>

  <div v-else-if="board && !layout.length" class="erp-card erp-ink flex flex-col items-center gap-3 px-5 py-10 text-center">
    <p class="m-0 text-sm font-semibold">No charts on your dashboard</p>
    <p class="m-0 max-w-md text-[13px] text-erp-muted">Add the charts you want to see here. They are saved to your account, so they follow you to any computer.</p>
    <div class="flex gap-2">
      <button type="button" class="erp-btn erp-btn-add" @click="adding = true"><Plus :size="14" :stroke-width="2.5" aria-hidden="true" />Add chart</button>
      <button type="button" class="erp-btn erp-btn-secondary" :disabled="busy" @click="reset">Put back the default charts</button>
    </div>
  </div>

  <!-- Phones and small screens: one column, in board order -->
  <div v-else-if="board && narrow" class="flex flex-col gap-4">
    <div v-for="item in ordered" :key="item.i" :style="{ height: `${Math.max(item.h * ROW_H, 300)}px` }">
      <ChartCard
        v-if="byKey.get(String(item.i))"
        :card="byKey.get(String(item.i))!"
        :view="views[String(item.i)]"
        :editable="!busy"
        @view="(v) => setView(String(item.i), v)"
        @remove="remove(String(item.i))"
      />
    </div>
  </div>

  <div v-else-if="board" class="cb-desk -mx-4 -my-2" :class="{ 'opacity-70': busy }" :aria-busy="busy">
    <GridLayout
      v-model:layout="layout"
      :col-num="COLS"
      :row-height="ROW_H"
      :margin="[GAP, GAP]"
      :is-draggable="!busy"
      :is-resizable="!busy"
      :vertical-compact="true"
      :use-css-transforms="true"
      drag-allow-from=".chart-drag"
      drag-ignore-from=".no-drag, button, a, input"
      @layout-updated="onLayout"
    >
      <GridItem v-for="item in layout" :key="item.i" :x="item.x" :y="item.y" :w="item.w" :h="item.h" :i="item.i" :min-w="3" :min-h="2" :max-h="8">
        <ChartCard
          v-if="byKey.get(String(item.i))"
          :card="byKey.get(String(item.i))!"
          :view="views[String(item.i)]"
          :editable="!busy"
          @view="(v) => setView(String(item.i), v)"
          @remove="remove(String(item.i))"
        />
      </GridItem>
    </GridLayout>
  </div>

  <!-- Add chart -->
  <Dialog v-model:visible="adding" data-tour="dash:add" modal :draggable="false" class="erp-dialog" :style="{ width: '600px' }">
    <template #header>
      <div>
        <h2 class="erp-display m-0 text-[17px] font-semibold tracking-[-0.02em]">Add a chart</h2>
        <p class="m-0 mt-1 text-[13px] text-erp-muted">
          It goes at the bottom of your dashboard. Every chart shows only what you are allowed to see.
          <template v-if="board"> {{ layout.length }} of {{ board.maxCards }} used.</template>
        </p>
      </div>
    </template>
    <ul v-if="board" class="m-0 flex list-none flex-col gap-2 p-0">
      <li v-for="c in board.catalogue" :key="c.key" class="flex items-center gap-3 rounded-lg border border-erp-border px-3 py-2.5">
        <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-mod-light text-mod-primary">
          <component :is="iconOf(c)" :size="17" aria-hidden="true" />
        </span>
        <span class="flex min-w-0 grow flex-col gap-0.5">
          <span class="text-[13px] font-semibold">{{ c.title }}</span>
          <span class="text-xs text-erp-muted">{{ c.description }}</span>
        </span>
        <span v-if="layout.some((l) => l.i === c.key)" class="shrink-0 text-xs font-semibold text-erp-muted">On your dashboard</span>
        <button
          v-else
          type="button"
          class="erp-btn erp-btn-secondary shrink-0"
          :disabled="busy || full"
          :title="full ? `A dashboard holds at most ${board.maxCards} charts. Remove one first.` : undefined"
          @click="add(c.key, c.title)"
        >
          Add
        </button>
      </li>
    </ul>
    <template #footer>
      <div class="flex w-full items-center justify-between gap-3">
        <button v-if="board && !board.isDefault" type="button" class="erp-link cursor-pointer border-0 bg-transparent p-0 text-[13px] font-semibold" :disabled="busy" @click="reset">
          Put back the default charts
        </button>
        <span v-else />
        <button type="button" class="erp-btn erp-btn-primary" @click="adding = false">Done</button>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
.cb-desk {
  transition: opacity 0.2s;
}
/* The cards rise in one after another when the board opens (MES dash-card-enter). */
.cb-desk :deep(.vgl-item) > :deep(.ch-card) {
  animation: cb-in 640ms cubic-bezier(0.16, 1, 0.3, 1) both;
}
@keyframes cb-in {
  from {
    opacity: 0;
    transform: translateY(18px) scale(0.97);
  }
}
@media (prefers-reduced-motion: reduce) {
  .cb-desk :deep(.vgl-item) > :deep(.ch-card) {
    animation: none;
  }
}
</style>
