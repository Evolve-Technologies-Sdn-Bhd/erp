<script setup lang="ts">
import { computed, ref } from 'vue'
import { ChevronDown, ChevronRight } from '@lucide/vue'
import FilterBar from '@/components/erp/FilterBar.vue'
import ListBox from '@/components/erp/ListBox.vue'
import Pager from '@/components/erp/Pager.vue'
import StatusChip from '@/components/erp/StatusChip.vue'
import StatusTabs from '@/components/erp/StatusTabs.vue'
import { useListPage } from '@/composables/useListPage'
import { formatDate } from '@/utils/format'
import StockPage from '../components/StockPage.vue'
import { coreStockApi, showingText } from '../stock'

/** C23 · Stock Adjustments (CoreStockAdjustments.html): what the warehouse proposed after a count or a check. */
const list = useListPage({ filterKeys: ['reason', 'item', 'warehouse'], fetch: coreStockApi.adjustments })
const answer = computed(() => list.data.value)
const rows = computed(() => answer.value?.items ?? [])
const showing = computed(() => showingText(answer.value, 'adjustments'))

const TABS = [
  { key: 'all', label: 'All' },
  { key: 'waiting', label: 'Waiting approval' },
  { key: 'approved', label: 'Approved' },
  { key: 'completed', label: 'Completed' },
  { key: 'rejected', label: 'Rejected' },
]
const REASONS = [
  { key: '', label: 'All' },
  { key: 'missing', label: 'Missing' },
  { key: 'damaged', label: 'Damaged' },
  { key: 'quarantine', label: 'Quarantine' },
  { key: 'found', label: 'Found / extra' },
  { key: 'other', label: 'Other' },
]

/** The adjustments opened to show their lines. */
const open = ref(new Set<string>())
const toggle = (code: string) => {
  const next = new Set(open.value)
  if (next.has(code)) next.delete(code)
  else next.add(code)
  open.value = next
}
</script>

<template>
  <StockPage title="Stock Adjustments" subtitle="Changes to stock the warehouse proposed after a count or a check. They change stock only once approved in the WMS." :source="answer?.source" :failed="list.failed.value">
    <StatusTabs :tabs="TABS" :counts="answer?.statusCounts" :active="list.params.value.status" @select="list.setStatus" />

    <ListBox :count="showing" open-filters>
      <template #filters>
        <div class="erp-chip-filters" role="group" aria-label="Reason">
          <span class="erp-chip-filters-label">Reason</span>
          <button v-for="r in REASONS" :key="r.key" type="button" class="erp-chip-filter" :class="{ on: (list.params.value.reason ?? '') === r.key }" :aria-pressed="(list.params.value.reason ?? '') === r.key" @click="list.setFilter('reason', r.key)">{{ r.label }}</button>
        </div>
        <FilterBar>
          <select class="erp-input" aria-label="Warehouse" :value="list.params.value.warehouse" @change="list.setFilter('warehouse', ($event.target as HTMLSelectElement).value)">
            <option value="">Warehouse: all</option>
            <option v-for="w in answer?.options.warehouses ?? []" :key="w" :value="w">{{ w }}</option>
          </select>
          <select class="erp-input" aria-label="Item" :value="list.params.value.item" @change="list.setFilter('item', ($event.target as HTMLSelectElement).value)">
            <option value="">Item: all</option>
            <option v-for="i in answer?.options.items ?? []" :key="i" :value="i">{{ i }}</option>
          </select>
          <input class="erp-input" type="date" aria-label="From" :value="list.params.value.dateFrom" @change="list.setFilter('dateFrom', ($event.target as HTMLInputElement).value)" />
          <input class="erp-input" type="date" aria-label="To" :value="list.params.value.dateTo" @change="list.setFilter('dateTo', ($event.target as HTMLInputElement).value)" />
        </FilterBar>
      </template>

      <div class="overflow-x-auto">
        <table class="erp-table min-w-[980px]">
          <thead>
            <tr>
              <th>Adjustment</th><th>Date</th><th>Warehouse</th><th>Item</th><th class="num">Increase</th><th class="num">Decrease</th><th>Reason</th><th>From stock take</th><th>By</th><th>Status</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="list.loading.value && !rows.length"><td colspan="10" class="text-erp-muted">Loading…</td></tr>
            <tr v-else-if="!rows.length"><td colspan="10" class="text-erp-muted">No adjustments match these filters.</td></tr>
            <template v-for="a in rows" :key="a.code">
              <tr>
                <td>
                  <button type="button" class="inline-flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 font-semibold whitespace-nowrap text-mod-primary" :aria-expanded="open.has(a.code)" @click="toggle(a.code)">
                    <component :is="open.has(a.code) ? ChevronDown : ChevronRight" :size="14" aria-hidden="true" />{{ a.code }}
                  </button>
                </td>
                <td class="whitespace-nowrap">{{ a.date ? formatDate(a.date) : '—' }}</td>
                <td>{{ a.warehouseName ?? a.warehouse ?? '—' }}<span v-if="a.warehouse" class="text-erp-muted"> · {{ a.warehouse }}</span></td>
                <td>
                  <span class="font-semibold">{{ a.items.join(', ') || '—' }}</span>
                  <span v-if="a.kept" class="text-erp-muted"> · {{ a.lineCount - a.kept }} of {{ a.lineCount }} lines</span>
                </td>
                <td class="num"><span v-if="a.increase" class="font-semibold text-chip-done-text">{{ a.increase }}</span></td>
                <td class="num"><span v-if="a.decrease" class="font-semibold text-note-error-text">{{ a.decrease }}</span></td>
                <td><span class="flex flex-wrap gap-1"><StatusChip v-for="r in a.reasons" :key="r.key" :status="r.key" :label="r.label" :group="r.group" /></span></td>
                <td>
                  <RouterLink v-if="a.stockTake && a.stockTakeId" :to="`/core/stock/takes/${a.stockTakeId}`" class="erp-link font-semibold">{{ a.stockTake }}</RouterLink>
                  <span v-else class="text-erp-subtle">Manual</span>
                </td>
                <td>{{ a.by ?? '—' }}</td>
                <td><StatusChip :status="a.status" :label="a.statusLabel" :group="a.statusGroup" /></td>
              </tr>
              <tr v-if="open.has(a.code)" class="bg-erp-head">
                <td></td>
                <td colspan="9" class="whitespace-normal">
                  <div v-for="(l, n) in a.lines" :key="n" class="py-0.5 text-[13px] text-erp-muted">
                    <span class="font-semibold text-erp-text">{{ l.type === 'INCREASE' ? '+' : '−' }}{{ l.quantity }} {{ l.itemCode }}</span>
                    · {{ l.reason }}<template v-if="l.serial"> · serial {{ l.serial }}</template><template v-if="l.rack"> · {{ l.rack }}</template><template v-if="l.note"> · {{ l.note }}</template>
                  </div>
                  <div v-if="a.kept" class="py-0.5 text-[13px] text-erp-muted">The other {{ a.kept }} tags were found and are kept as good.</div>
                </td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>
      <p class="m-0 px-1 pt-2 text-xs text-erp-muted">Approving, rejecting and completing an adjustment are done in the WMS. The ERP only shows them.</p>

      <template #footer>
        <div class="mt-auto flex items-center justify-end pt-2">
          <Pager v-if="answer" :page="answer.page" :page-size="answer.pageSize" :total="answer.total" @change="list.setPage" />
        </div>
      </template>
    </ListBox>
  </StockPage>
</template>
