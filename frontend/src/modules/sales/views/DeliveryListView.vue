<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import DatePicker from 'primevue/datepicker'
import Column from 'primevue/column'
import Dialog from 'primevue/dialog'
import { useConfirm } from 'primevue/useconfirm'
import { useToast } from 'primevue/usetoast'
import { Plus } from '@lucide/vue'
import DataList from '@/components/erp/DataList.vue'
import FilterBar from '@/components/erp/FilterBar.vue'
import KpiCard from '@/components/erp/KpiCard.vue'
import ListBox from '@/components/erp/ListBox.vue'
import RowMenu from '@/components/erp/RowMenu.vue'
import PageHeader from '@/components/erp/PageHeader.vue'
import Pager from '@/components/erp/Pager.vue'
import StatusChip from '@/components/erp/StatusChip.vue'
import StatusTabs from '@/components/erp/StatusTabs.vue'
import BranchFilter from '@/components/erp/BranchFilter.vue'
import { useListPage } from '@/composables/useListPage'
import { useViewBranch } from '@/composables/useViewBranch'
import { useSession } from '@/composables/useSession'
import { formatDate, formatQty } from '@/utils/format'
import { salesDeliveriesApi } from '../api/sales'
import type { DeliveryListItem, DeliveryOverview } from '../types'

/** S15 · Delivery orders (DeliveryList.html): what is waiting to be delivered, and the delivery orders. */
const router = useRouter()
const route = useRoute()
const toast = useToast()
const confirm = useConfirm()
const { can, today } = useSession()

const overview = ref<DeliveryOverview | null>(null)
const loadingOverview = ref(true)
async function loadOverview() {
  loadingOverview.value = true
  try {
    overview.value = await salesDeliveriesApi.overview()
  } finally {
    loadingOverview.value = false
  }
}
onMounted(loadOverview)

const list = useListPage({ filterKeys: ['branch', 'driver', 'salesOrder'], fetch: salesDeliveriesApi.list })

// Filters (2 Dec 2026): search, status, dates, sales order, driver or installer; all kept in the address.
const typed = (key: 'driver' | 'salesOrder') => {
  const text = ref(list.params.value[key] ?? '')
  let timer: ReturnType<typeof setTimeout> | undefined
  watch(text, (value) => {
    clearTimeout(timer)
    timer = setTimeout(() => list.setFilter(key, value.trim()), 350)
  })
  return text
}
const driverText = typed('driver')
const orderText = typed('salesOrder')
const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const dateRange = ref<Date[] | null>(
  list.params.value.dateFrom && list.params.value.dateTo ? [new Date(`${list.params.value.dateFrom}T00:00`), new Date(`${list.params.value.dateTo}T00:00`)] : null,
)
function onDateRange(value: Date | Date[] | (Date | null)[] | null | undefined) {
  const [from, to] = Array.isArray(value) ? value : []
  if (!value || (from && to)) list.setFilters({ dateFrom: from ? isoDay(from) : undefined, dateTo: to ? isoDay(to) : undefined })
}
const anyFilter = computed(() => ['q', 'dateFrom', 'driver', 'salesOrder', 'branch'].some((k) => !!list.params.value[k]) || (list.params.value.status ?? 'all') !== 'all')
function clearFilters() {
  driverText.value = ''
  orderText.value = ''
  dateRange.value = null
  list.setFilters({ dateFrom: undefined, dateTo: undefined, driver: undefined, salesOrder: undefined, branch: undefined })
}
// The person's branches: the Branch filter and column appear for someone working in more than one.
const view = useViewBranch()
const branchColumn = computed(() => view.several.value && !view.code.value)
const rows = computed(() => list.data.value?.items ?? [])
const showing = computed(() => {
  const d = list.data.value
  if (!d || !d.total) return ''
  return `Showing ${Math.min(d.page * d.pageSize, d.total) - (d.page - 1) * d.pageSize} of ${d.total}`
})

const kpis = computed(() => overview.value?.kpis)

// ── Waiting to be delivered: search, state and pages (2 Dec 2026) ─────────────
// The whole list comes with the overview, so it is filtered and paged here; an order's lines stay on one page.
// Kept in the address beside the delivery order list's own filters (wq, wstate, wpage).
// A page holds whole orders; "Orders per page" is picked like the rows per page of every list (wsize, 10 unless chosen).
const WAIT_SIZES = [5, 10, 25, 50]
const WAIT_SIZE_DEFAULT = 10
type WaitKey = 'wq' | 'wstate' | 'wpage' | 'wsize'
const waitQuery = (k: WaitKey) => String(route.query[k] ?? '')
function setWait(patch: Partial<Record<WaitKey, string | undefined>>) {
  void router.replace({ query: { ...route.query, ...Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, v || undefined])) } })
}
const waitText = ref(waitQuery('wq'))
let waitTimer: ReturnType<typeof setTimeout> | undefined
watch(waitText, (v) => {
  clearTimeout(waitTimer)
  waitTimer = setTimeout(() => setWait({ wq: v.trim(), wstate: waitQuery('wstate'), wpage: undefined }), 300)
})
const WAIT_STATES: { key: string; label: string }[] = [
  { key: 'READY', label: 'Ready' },
  { key: 'NO_STOCK', label: 'Waiting for stock' },
  { key: 'PURCHASE', label: 'Waiting for purchase' },
  { key: 'DEPOSIT', label: 'Waiting for deposit' },
  { key: 'BOOKING', label: 'Waiting for booking' },
]
const waitMatches = computed(() => {
  const words = waitQuery('wq').toLowerCase().split(/\s+/).filter(Boolean)
  const state = waitQuery('wstate')
  return (overview.value?.waiting ?? []).filter((r) => {
    if (state && r.state !== state) return false
    const text = `${r.orderNo} ${r.customerName} ${r.itemCode} ${r.itemName}`.toLowerCase()
    return words.every((w) => text.includes(w))
  })
})
/** The orders that match, in the list's order; a page holds whole orders. */
const waitOrderIds = computed(() => [...new Set(waitMatches.value.map((r) => r.orderId))])
const waitSize = computed(() => {
  const n = Number(waitQuery('wsize'))
  return WAIT_SIZES.includes(n) ? n : WAIT_SIZE_DEFAULT
})
const waitPage = computed(() => Math.min(Math.max(1, Number(waitQuery('wpage')) || 1), Math.max(1, Math.ceil(waitOrderIds.value.length / waitSize.value))))
const waitShown = computed(() => {
  const ids = new Set(waitOrderIds.value.slice((waitPage.value - 1) * waitSize.value, waitPage.value * waitSize.value))
  return waitMatches.value.filter((r) => ids.has(r.orderId))
})
/** The shared table wants an id on each row: an order line is its order and line number. */
const waitRows = computed(() => waitShown.value.map((r) => ({ ...r, id: `${r.orderId}-${r.lineNo}` })))
const waitFiltered = computed(() => Boolean(waitQuery('wq') || waitQuery('wstate')))
const DO_TABS = [
  { key: 'all', label: 'All' },
  { key: 'draft', label: 'Draft' },
  { key: 'confirmed', label: 'Delivered' },
]
const activeFilters = computed(() => ['dateFrom', 'driver', 'salesOrder', 'branch'].filter((k) => !!list.params.value[k]).length)
const waitCount = computed(() => {
  if (!overview.value?.waiting.length) return ''
  const n = waitOrderIds.value.length
  return `${n} order${n === 1 ? '' : 's'}${waitFiltered.value ? ' match' : ' waiting'}`
})
function clearWait() {
  setWait({ wq: waitQuery('wq'), wstate: undefined, wpage: undefined })
}
const joinNos = (nos: string[]) => (nos.length > 1 ? `${nos.slice(0, -1).join(', ')} and ${nos.at(-1)}` : (nos[0] ?? '—'))
const canCreate = computed(() => can('sales.delivery.edit'))

// ── Creating a DO ────────────────────────────────────────────────────────────
type WaitingRow = DeliveryOverview['waiting'][number]
const creating = ref(false)
async function create(orderId: string) {
  creating.value = true
  try {
    const d = await salesDeliveriesApi.create(orderId)
    toast.add({ severity: 'success', summary: `${d.docNo} created`, detail: `From ${d.order.no}. Check what leaves the warehouse, then confirm.`, life: 3500 })
    void router.push(`/sales/deliveries/${d.id}`)
  } finally {
    creating.value = false
    pickOpen.value = false
  }
}

const HOLD_TEXT: Record<Exclude<WaitingRow['state'], 'READY' | 'BOOKING'>, (r: WaitingRow) => { header: string; message: string }> = {
  NO_STOCK: (r) => ({
    header: `No stock of ${r.itemCode} shown`,
    message: `The stock list shows ${formatQty(r.onHand)} ${r.uomCode} at the warehouse. Inventory is not connected yet, so create the DO only if the goods are really there.`,
  }),
  PURCHASE: (r) => ({
    header: r.purchase?.state === 'PO_CANCELLED' ? `Purchase cancelled part of ${r.purchaseOrderNo}` : `${r.itemCode} is bought to order`,
    message: `${r.purchase?.state === 'PO_CANCELLED' ? `${r.purchase.label}. Ask Purchase for another supplier, or cancel the order balance.` : r.purchase?.state === 'PART_RECEIVED' ? `Only part has arrived (${r.purchase.label}).` : r.purchaseOrderNo ? `Purchase order ${r.purchaseOrderNo} has not arrived yet.` : r.purchase ? `${r.purchase.label}.` : 'The goods have not arrived yet.'} Create the DO only if the goods are in the warehouse.`,
  }),
  DEPOSIT: (r) => ({
    header: `Deposit not paid on ${r.proforma?.docNo}`,
    message: `${r.orderNo} waits for a deposit of RM ${r.proforma?.amount}. You can prepare the DO now, but it cannot be confirmed until the deposit is paid.`,
  }),
}

function act(r: WaitingRow) {
  if (r.draft) {
    void router.push(`/sales/deliveries/${r.draft.id}`)
    return
  }
  if (r.state === 'READY') {
    void create(r.orderId)
    return
  }
  if (r.state === 'BOOKING') return
  const text = HOLD_TEXT[r.state](r)
  confirm.require({ header: text.header, message: text.message, acceptLabel: 'Create DO anyway', rejectLabel: 'Not now', accept: () => create(r.orderId) })
}
const actLabel = (r: WaitingRow) => {
  if (r.draft) return `Open ${r.draft.docNo}`
  if (r.state === 'BOOKING') return 'Waiting for booking'
  if (r.state === 'NO_STOCK') return 'Waiting for stock'
  if (r.state === 'PURCHASE') return 'Waiting for purchase'
  if (r.state === 'DEPOSIT') return `Deposit · ${r.proforma?.docNo}`
  return 'Create DO'
}

// "New delivery order": pick one of the orders waiting to be delivered.
const pickOpen = ref(false)
const waitingOrders = computed(() => {
  const seen = new Map<string, { orderId: string; orderNo: string; customerName: string; items: string[]; draft: WaitingRow['draft'] }>()
  for (const r of overview.value?.waiting ?? []) {
    if (r.state === 'BOOKING') continue
    const entry = seen.get(r.orderId) ?? { orderId: r.orderId, orderNo: r.orderNo, customerName: r.customerName, items: [], draft: r.draft }
    entry.items.push(`${formatQty(r.balance)} × ${r.itemCode}`)
    seen.set(r.orderId, entry)
  }
  return [...seen.values()]
})

function importLater() {
  toast.add({ severity: 'info', summary: 'Import', detail: 'Bulk upload of delivery orders comes later.', life: 3000 })
}

async function exportCsv() {
  const all: DeliveryListItem[] = []
  for (let page = 1; ; page++) {
    const result = await salesDeliveriesApi.list({ page, pageSize: 100 })
    all.push(...result.items)
    if (all.length >= result.total || result.items.length === 0) break
  }
  const cell = (v: string) => `"${v.replace(/"/g, '""')}"`
  const lines = [
    ['DO no', 'Date', 'Customer', 'From order', 'Qty', 'Vehicle', 'Driver', 'Consignment note', 'Status'].map(cell).join(','),
    ...all.map((d) => [d.docNo, d.docDate, d.customerName, d.salesOrderNo, formatQty(d.qty), d.vehicle ?? '', d.driver ?? '', d.consignmentNote ?? '', d.statusLabel].map(cell).join(',')),
  ]
  const url = URL.createObjectURL(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `delivery-orders-${today.value || 'export'}.csv`
  a.click()
  URL.revokeObjectURL(url)
}
</script>

<template>
  <div class="flex grow flex-col gap-4">
    <PageHeader title="Delivery orders" subtitle="Confirmed here in Sales until the Inventory module takes over picking and delivery.">
      <template #actions>
        <button type="button" class="erp-btn erp-btn-import" @click="importLater">Import</button>
        <button type="button" class="erp-btn erp-btn-export" @click="exportCsv">Export</button>
        <button v-if="canCreate" type="button" class="erp-btn erp-btn-add" :disabled="!waitingOrders.length" @click="pickOpen = true">
          <Plus :size="14" :stroke-width="2.5" aria-hidden="true" />New delivery order
        </button>
      </template>
    </PageHeader>

    <div class="grid grid-cols-4 gap-4">
      <KpiCard label="Orders waiting to be delivered" :value="kpis?.waiting.orders ?? '—'" :sub="kpis ? `${formatQty(kpis.waiting.units)} units in total` : ''" :loading="loadingOverview" />
      <KpiCard label="Due in the next 14 days" :value="kpis?.dueSoon.orders ?? '—'" :sub="kpis ? (kpis.dueSoon.orders ? joinNos(kpis.dueSoon.orderNos) : 'Nothing due') : ''" :loading="loadingOverview" />
      <KpiCard label="Draft delivery orders" :value="kpis?.drafts.count ?? '—'" :sub="kpis ? (kpis.drafts.count ? `${joinNos(kpis.drafts.docNos)} · not confirmed` : 'None') : ''" :loading="loadingOverview" />
      <KpiCard
        label="Delivered this month"
        :value="kpis ? formatQty(kpis.deliveredThisMonth.units) : '—'"
        :sub="kpis ? `units on ${kpis.deliveredThisMonth.deliveries} delivery ${kpis.deliveredThisMonth.deliveries === 1 ? 'order' : 'orders'}` : ''"
        :loading="loadingOverview"
      />
    </div>

    <!-- Waiting to be delivered: the shared list box, filtered and paged here (the overview brings the whole list) -->
    <section data-tour="dl:waiting" class="flex min-w-0 flex-col gap-3.5">
      <PageHeader title="Waiting to be delivered" subtitle="Released orders with a balance. An order's lines stay together on one page." />
      <ListBox v-model:search="waitText" placeholder="Search order, customer or item" :count="waitCount" :active-filters="waitQuery('wstate') ? 1 : 0" :on-clear="clearWait">
        <template #filters>
          <FilterBar :columns="4">
            <select data-tour="dl:waiting-filters" class="erp-input" aria-label="Filter by what it waits for" :value="waitQuery('wstate')" @change="setWait({ wq: waitQuery('wq'), wstate: ($event.target as HTMLSelectElement).value, wpage: undefined })">
              <option value="">Everything waiting</option>
              <option v-for="st in WAIT_STATES" :key="st.key" :value="st.key">{{ st.label }}</option>
            </select>
          </FilterBar>
        </template>
        <DataList :rows="waitRows" :loading="loadingOverview" :numbered="false" :empty-text="overview?.waiting.length ? 'Nothing waiting matches these filters.' : 'Nothing is waiting to be delivered.'">
          <Column header="Sales order">
            <template #body="{ data }: { data: WaitingRow }"><RouterLink :to="`/sales/orders/${data.orderId}`" class="erp-link font-semibold whitespace-nowrap">{{ data.orderNo }}</RouterLink></template>
          </Column>
          <Column header="Customer" field="customerName" />
          <Column header="Item">
            <template #body="{ data }: { data: WaitingRow }">{{ data.itemCode }} · {{ data.itemName }}</template>
          </Column>
          <Column header="Balance" class="erp-col-num">
            <template #body="{ data }: { data: WaitingRow }">{{ formatQty(data.balance) }}</template>
          </Column>
          <Column header="Wanted by">
            <template #body="{ data }: { data: WaitingRow }"><span class="whitespace-nowrap">{{ formatDate(data.wantedBy ?? '') || '—' }}</span></template>
          </Column>
          <Column header="Stock">
            <template #body="{ data: r }: { data: WaitingRow }">
              <span v-if="r.isBuyToOrder && r.purchase?.state === 'RECEIVED'" class="rounded-md bg-chip-done-bg px-2 py-0.5 text-xs font-semibold whitespace-nowrap text-chip-done-text" :title="r.purchase.label">Received · {{ r.purchaseOrderNo }}</span>
              <span v-else-if="r.isBuyToOrder && r.purchase?.state === 'PO_CANCELLED'" class="rounded-md bg-note-warn-bg px-2 py-0.5 text-xs font-semibold whitespace-nowrap text-attention" :title="r.purchase.label">PO cancelled</span>
              <span v-else-if="r.isBuyToOrder && Number(r.onHand) < Number(r.balance)" class="rounded-md bg-erp-head px-2 py-0.5 text-xs font-semibold whitespace-nowrap text-erp-subtle" :title="r.purchase?.label">Buy to order</span>
              <span v-else-if="Number(r.onHand) > 0" class="rounded-md bg-chip-done-bg px-2 py-0.5 text-xs font-semibold whitespace-nowrap text-chip-done-text">{{ formatQty(r.onHand) }} in stock</span>
              <span v-else class="rounded-md bg-note-warn-bg px-2 py-0.5 text-xs font-semibold whitespace-nowrap text-attention">0 in stock</span>
            </template>
          </Column>
          <Column header="Action" header-class="text-right">
            <template #body="{ data: r }: { data: WaitingRow }">
              <div class="text-right">
                <button
                  v-if="canCreate && r.state !== 'BOOKING'"
                  type="button"
                  class="erp-btn whitespace-nowrap"
                  :class="r.state === 'READY' && !r.draft ? 'erp-btn-primary' : 'erp-btn-secondary'"
                  :disabled="creating"
                  @click="act(r)"
                >
                  {{ actLabel(r) }}
                </button>
                <span v-else class="text-xs whitespace-nowrap text-erp-muted">{{ actLabel(r) }}</span>
              </div>
            </template>
          </Column>
        </DataList>
        <template #footer>
          <Pager
            v-if="overview"
            rows-label="Orders per page"
            :sizes="WAIT_SIZES"
            :page="waitPage"
            :page-size="waitSize"
            :total="waitOrderIds.length"
            @change="(n: number) => setWait({ wpage: n > 1 ? String(n) : undefined })"
            @size="(n: number) => setWait({ wsize: n === WAIT_SIZE_DEFAULT ? undefined : String(n), wpage: undefined })"
          />
        </template>
      </ListBox>
    </section>

    <!-- Delivery orders: the shared list box, as every other list -->
    <section data-tour="dl:list" class="flex min-w-0 flex-col gap-3.5">
      <PageHeader title="List of Delivery Orders" subtitle="Drafts and delivered orders, newest first." />
      <StatusTabs :tabs="DO_TABS" :counts="list.data.value?.statusCounts" :active="list.params.value.status" @select="list.setStatus" />
      <ListBox placeholder="Search DO, customer, order or note" :count="showing" :active-filters="activeFilters" :on-clear="clearFilters" open-filters>
        <template #filters>
          <FilterBar :columns="view.canFilter.value ? 4 : 3">
            <DatePicker
              v-model="dateRange"
              selection-mode="range"
              date-format="d M yy"
              placeholder="Filter by date"
              :manual-input="false"
              show-button-bar
              fluid
              class="erp-date"
              @update:model-value="onDateRange"
              @clear-click="onDateRange(null)"
            />
            <input v-model="orderText" class="erp-input" placeholder="Filter by sales order no" aria-label="Filter by sales order" />
            <input v-model="driverText" class="erp-input" placeholder="Filter by driver or installer" aria-label="Filter by driver or installer" />
            <BranchFilter :model-value="list.params.value.branch ?? ''" @update:model-value="(v) => list.setFilter('branch', v)" />
          </FilterBar>
        </template>
        <DataList :rows="rows" :loading="list.loading.value" :empty-text="anyFilter ? 'No delivery orders match these filters.' : 'No delivery orders yet.'">
          <Column header="DO no">
            <template #body="{ data: d }: { data: DeliveryListItem }">
              <span v-if="d.isMigrated" class="font-semibold whitespace-nowrap">{{ d.docNo }}</span>
              <RouterLink v-else :to="`/sales/deliveries/${d.id}`" class="erp-link font-semibold whitespace-nowrap">{{ d.docNo }}</RouterLink>
            </template>
          </Column>
          <Column header="Date">
            <template #body="{ data: d }: { data: DeliveryListItem }"><span class="whitespace-nowrap">{{ formatDate(d.docDate) }}</span></template>
          </Column>
          <Column header="Customer" field="customerName" />
          <Column header="From order">
            <template #body="{ data: d }: { data: DeliveryListItem }">
              <RouterLink v-if="d.salesOrderId" :to="`/sales/orders/${d.salesOrderId}`" class="erp-link whitespace-nowrap">{{ d.salesOrderNo }}</RouterLink>
              <span v-else class="whitespace-nowrap">{{ d.salesOrderNo }}</span>
            </template>
          </Column>
          <Column header="Qty" class="erp-col-num">
            <template #body="{ data: d }: { data: DeliveryListItem }">{{ formatQty(d.qty) }}</template>
          </Column>
          <Column header="Vehicle · driver">
            <template #body="{ data: d }: { data: DeliveryListItem }"><span class="whitespace-nowrap">{{ [d.vehicle, d.driver].filter(Boolean).join(' · ') || '—' }}</span></template>
          </Column>
          <Column header="Consignment note">
            <template #body="{ data: d }: { data: DeliveryListItem }"><span class="whitespace-nowrap">{{ d.consignmentNote ?? '—' }}</span></template>
          </Column>
          <Column v-if="branchColumn" header="Branch">
            <template #body="{ data: d }: { data: DeliveryListItem }"><span class="whitespace-nowrap">{{ view.nameOf(d.branchCode) }}</span></template>
          </Column>
          <Column header="Status">
            <template #body="{ data: d }: { data: DeliveryListItem }"><StatusChip :status="d.status" :label="d.statusLabel" :group="d.status === 'CONFIRMED' ? 'released' : 'draft'" /></template>
          </Column>
          <Column header="" header-class="w-[56px]">
            <template #body="{ data: d }: { data: DeliveryListItem }">
              <RowMenu v-if="!d.isMigrated" :items="[{ label: 'Open', to: `/sales/deliveries/${d.id}` }]" />
            </template>
          </Column>
        </DataList>
        <template #footer>
          <Pager v-if="list.data.value" :sizes="[5, 10, 25, 50]" :page="list.data.value.page" :page-size="list.data.value.pageSize" :total="list.data.value.total" @change="list.setPage" @size="(n: number) => list.setFilters({ pageSize: String(n), page: undefined })" />
        </template>
      </ListBox>
    </section>

    <Dialog v-model:visible="pickOpen" modal :draggable="false" class="erp-dialog" :style="{ width: '520px' }" header="New delivery order">
      <p class="m-0 mb-3 text-[13px] text-erp-subtle">Pick the released order to deliver. Everything still open is copied; change the quantities on the next screen.</p>
      <div class="flex flex-col gap-2">
        <button
          v-for="o in waitingOrders"
          :key="o.orderId"
          type="button"
          class="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-erp-border bg-erp-card px-3.5 py-2.5 text-left text-[13px] hover:bg-erp-head"
          :disabled="creating"
          @click="o.draft ? router.push(`/sales/deliveries/${o.draft.id}`) : create(o.orderId)"
        >
          <span>
            <span class="font-semibold">{{ o.orderNo }}</span> · {{ o.customerName }}
            <span class="block text-xs text-erp-muted">{{ o.items.join(', ') }}</span>
          </span>
          <span class="text-xs font-semibold whitespace-nowrap text-mod-accent">{{ o.draft ? `Open ${o.draft.docNo}` : 'Create DO' }}</span>
        </button>
      </div>
    </Dialog>
  </div>
</template>
