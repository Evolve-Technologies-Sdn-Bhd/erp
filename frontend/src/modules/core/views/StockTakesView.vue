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
import { coreStockApi, showingText, type StockTakeRow } from '../stock'

/** C21 · Stock Take Sheets (CoreStockTakes.html): the counts made with the handheld in the WMS. */
const list = useListPage({ filterKeys: ['warehouse'], fetch: coreStockApi.takes })
const answer = computed(() => list.data.value)
const rows = computed(() => answer.value?.items ?? [])
const showing = computed(() => showingText(answer.value, 'stock takes'))

const TABS = [
  { key: 'all', label: 'All' },
  { key: 'counting', label: 'Counting' },
  { key: 'done', label: 'Done' },
  { key: 'waiting', label: 'Adjustment waiting' },
  { key: 'adjusted', label: 'Adjusted' },
]
</script>

<template>
  <StockPage title="Stock Take Sheets" subtitle="The counts the warehouse made with the handheld: what the system expected, what was found and the difference." :source="answer?.source" :failed="list.failed.value">
    <StatusTabs :tabs="TABS" :counts="answer?.statusCounts" :active="list.params.value.status" @select="list.setStatus" />

    <ListBox :count="showing" open-filters>
      <template #filters>
        <FilterBar :columns="3">
          <select class="erp-input" aria-label="Warehouse" :value="list.params.value.warehouse" @change="list.setFilter('warehouse', ($event.target as HTMLSelectElement).value)">
            <option value="">Warehouse: all</option>
            <option v-for="w in answer?.options.warehouses ?? []" :key="w" :value="w">{{ w }}</option>
          </select>
          <input class="erp-input" type="date" aria-label="From" :value="list.params.value.dateFrom" @change="list.setFilter('dateFrom', ($event.target as HTMLInputElement).value)" />
          <input class="erp-input" type="date" aria-label="To" :value="list.params.value.dateTo" @change="list.setFilter('dateTo', ($event.target as HTMLInputElement).value)" />
        </FilterBar>
      </template>

      <DataList :rows="rows" :loading="list.loading.value" empty-text="No stock takes match these filters.">
        <Column header="Stock take">
          <template #body="{ data }: { data: StockTakeRow }">
            <RouterLink :to="`/core/stock/takes/${data.id}`" class="erp-link font-semibold whitespace-nowrap">{{ data.code }}</RouterLink>
          </template>
        </Column>
        <Column header="Date">
          <template #body="{ data }: { data: StockTakeRow }"><span class="whitespace-nowrap">{{ data.date ? formatDate(data.date) : '—' }}</span></template>
        </Column>
        <Column header="Warehouse">
          <template #body="{ data }: { data: StockTakeRow }">{{ data.warehouseName ?? data.warehouse ?? '—' }}<span v-if="data.warehouse" class="text-erp-muted"> · {{ data.warehouse }}</span></template>
        </Column>
        <Column header="Where" field="where" />
        <Column header="Counted" field="kind" />
        <Column header="Counted by">
          <template #body="{ data }: { data: StockTakeRow }">{{ data.countedBy ?? '—' }}</template>
        </Column>
        <Column header="Expected" class="erp-col-num" field="expected" />
        <Column header="Found" class="erp-col-num">
          <template #body="{ data }: { data: StockTakeRow }">{{ data.found ?? '—' }}</template>
        </Column>
        <Column header="Difference" class="erp-col-num">
          <template #body="{ data }: { data: StockTakeRow }">
            <span v-if="data.difference === null" class="text-erp-subtle">—</span>
            <span v-else :class="data.difference < 0 ? 'font-semibold text-note-error-text' : data.difference > 0 ? 'font-semibold text-chip-done-text' : 'text-erp-muted'">{{ data.difference > 0 ? `+${data.difference}` : data.difference }}</span>
          </template>
        </Column>
        <Column header="Status">
          <template #body="{ data }: { data: StockTakeRow }"><StatusChip :status="data.statusKey" :label="data.statusLabel" :group="data.statusGroup" /></template>
        </Column>
      </DataList>
      <p class="m-0 px-1 pt-2 text-xs text-erp-muted">A stock take is started and counted in the WMS. While counting, its tags are locked there.</p>

      <template #footer>
        <div class="mt-auto flex items-center justify-end pt-2">
          <Pager v-if="answer" :page="answer.page" :page-size="answer.pageSize" :total="answer.total" @change="list.setPage" />
        </div>
      </template>
    </ListBox>
  </StockPage>
</template>
