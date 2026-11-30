<script setup lang="ts">
import { computed } from 'vue'
import Column from 'primevue/column'
import DataList from '@/components/erp/DataList.vue'
import FilterBar from '@/components/erp/FilterBar.vue'
import ListBox from '@/components/erp/ListBox.vue'
import Pager from '@/components/erp/Pager.vue'
import StatusChip from '@/components/erp/StatusChip.vue'
import StatusTabs from '@/components/erp/StatusTabs.vue'
import { useListPage } from '@/composables/useListPage'
import { formatDate } from '@/utils/format'
import StockPage from '../components/StockPage.vue'
import { coreStockApi, showingText, type StockMove } from '../stock'

/** C20 · Stock Transactions (CoreStockTransactions.html): every stock movement in the WMS, newest first. */
const list = useListPage({ filterKeys: ['item', 'warehouse'], fetch: coreStockApi.transactions })
const answer = computed(() => list.data.value)
const rows = computed(() => answer.value?.items ?? [])
const showing = computed(() => showingText(answer.value, 'movements'))

const TABS = [
  { key: 'all', label: 'All' },
  { key: 'in', label: 'Goods in' },
  { key: 'out', label: 'Goods out' },
  { key: 'transfers', label: 'Transfers' },
  { key: 'moves', label: 'Moves' },
  { key: 'adjustments', label: 'Adjustments' },
]
</script>

<template>
  <StockPage title="Stock Transactions" subtitle="Every stock movement in the warehouse system, newest first: goods in, goods out, transfers, moves and adjustments." :source="answer?.source" :failed="list.failed.value">
    <StatusTabs :tabs="TABS" :counts="answer?.statusCounts" :active="list.params.value.status" @select="list.setStatus" />

    <ListBox :count="showing" open-filters>
      <template #filters>
        <FilterBar>
          <select class="erp-input" aria-label="Item" :value="list.params.value.item" @change="list.setFilter('item', ($event.target as HTMLSelectElement).value)">
            <option value="">Item: all</option>
            <option v-for="i in answer?.options.items ?? []" :key="i.code" :value="i.code">{{ i.code }} · {{ i.name }}</option>
          </select>
          <select class="erp-input" aria-label="Warehouse" :value="list.params.value.warehouse" @change="list.setFilter('warehouse', ($event.target as HTMLSelectElement).value)">
            <option value="">Warehouse: all</option>
            <option v-for="w in answer?.options.warehouses ?? []" :key="w" :value="w">{{ w }}</option>
          </select>
          <input class="erp-input" type="date" aria-label="From" :value="list.params.value.dateFrom" @change="list.setFilter('dateFrom', ($event.target as HTMLInputElement).value)" />
          <input class="erp-input" type="date" aria-label="To" :value="list.params.value.dateTo" @change="list.setFilter('dateTo', ($event.target as HTMLInputElement).value)" />
        </FilterBar>
      </template>

      <DataList :rows="rows" :loading="list.loading.value" empty-text="No stock movements match these filters.">
        <Column header="Date">
          <template #body="{ data }: { data: StockMove }"><span class="whitespace-nowrap">{{ data.date ? formatDate(data.date) : '—' }}</span></template>
        </Column>
        <Column header="Type">
          <template #body="{ data }: { data: StockMove }"><StatusChip :status="data.kind" :label="data.kindLabel" :group="data.kindGroup" /></template>
        </Column>
        <Column header="Reference">
          <template #body="{ data }: { data: StockMove }"><span class="font-semibold whitespace-nowrap">{{ data.reference }}</span></template>
        </Column>
        <Column header="Item">
          <template #body="{ data }: { data: StockMove }"><span class="font-semibold">{{ data.itemCode }}</span> <span class="text-erp-muted">{{ data.itemName !== data.itemCode ? data.itemName : '' }}</span></template>
        </Column>
        <Column header="Warehouse">
          <template #body="{ data }: { data: StockMove }">{{ data.warehouse ?? '—' }}</template>
        </Column>
        <Column header="In" class="erp-col-num">
          <template #body="{ data }: { data: StockMove }"><span v-if="data.qtyIn !== null" :class="data.pending ? 'text-erp-subtle' : 'font-semibold text-chip-done-text'">{{ data.qtyIn }}</span></template>
        </Column>
        <Column header="Out" class="erp-col-num">
          <template #body="{ data }: { data: StockMove }"><span v-if="data.qtyOut !== null" :class="data.pending ? 'text-erp-subtle' : 'font-semibold text-note-error-text'">{{ data.qtyOut }}</span></template>
        </Column>
        <Column header="Status">
          <template #body="{ data }: { data: StockMove }"><span class="whitespace-nowrap text-erp-muted">{{ data.status }}</span></template>
        </Column>
        <Column header="Note">
          <template #body="{ data }: { data: StockMove }"><span class="text-erp-muted">{{ data.note ?? '' }}</span></template>
        </Column>
      </DataList>
      <p class="m-0 px-1 pt-2 text-xs text-erp-muted">Grey quantities have not changed stock yet: an adjustment waiting for approval, goods received but not on a shelf, goods picked but not shipped.</p>

      <template #footer>
        <div class="mt-auto flex items-center justify-end pt-2">
          <Pager v-if="answer" :page="answer.page" :page-size="answer.pageSize" :total="answer.total" @change="list.setPage" />
        </div>
      </template>
    </ListBox>
  </StockPage>
</template>
