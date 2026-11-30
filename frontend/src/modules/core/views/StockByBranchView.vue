<script setup lang="ts">
import { computed } from 'vue'
import Column from 'primevue/column'
import DataList from '@/components/erp/DataList.vue'
import FilterBar from '@/components/erp/FilterBar.vue'
import KpiCard from '@/components/erp/KpiCard.vue'
import ListBox from '@/components/erp/ListBox.vue'
import Pager from '@/components/erp/Pager.vue'
import StatusChip from '@/components/erp/StatusChip.vue'
import { useListPage } from '@/composables/useListPage'
import { formatQty } from '@/utils/format'
import StockPage from '../components/StockPage.vue'
import { coreStockApi, showingText, type BranchStockRow } from '../stock'

/** C19 · All Branches Stock (CoreStockByBranch.html): each item on the shelf in every warehouse, from the WMS. */
const list = useListPage({ filterKeys: ['warehouse', 'group', 'show'], fetch: coreStockApi.byBranch })
const answer = computed(() => list.data.value)
const rows = computed(() => answer.value?.items ?? [])
const showing = computed(() => showingText(answer.value, 'items'))
const loading = computed(() => list.loading.value && !answer.value)
const lowest = computed(() => answer.value?.summary.lowest)
</script>

<template>
  <StockPage title="All Branches Stock" subtitle="Each item on the shelf in every branch's warehouse, from the warehouse system." :source="answer?.source" :failed="list.failed.value">
    <div class="grid grid-cols-4 gap-3">
      <KpiCard label="Items in stock" :value="answer?.summary.items ?? '—'" :sub="answer ? `of ${answer.summary.stockItems} items in the WMS` : undefined" :loading="loading" compact />
      <KpiCard label="Units on the shelf" :value="answer?.summary.units ?? '—'" :sub="answer ? `${answer.options.warehouses.length} warehouse${answer.options.warehouses.length === 1 ? '' : 's'}` : undefined" :loading="loading" compact />
      <KpiCard label="Reserved for orders" :value="answer?.summary.reserved ?? '—'" sub="Picked, not shipped yet" :loading="loading" compact />
      <KpiCard
        label="Below reorder level"
        :value="answer?.summary.belowReorder ?? '—'"
        :sub="lowest ? `${lowest.itemCode} · ${lowest.total} of ${formatQty(lowest.reorderLevel ?? '0')}` : undefined"
        :tone="answer?.summary.belowReorder ? 'warning' : 'default'"
        :loading="loading"
        compact
      />
    </div>

    <ListBox :count="showing" open-filters>
      <template #filters>
        <div v-if="answer?.options.groups.length" class="erp-chip-filters" role="group" aria-label="Item group">
          <span class="erp-chip-filters-label">Group</span>
          <button type="button" class="erp-chip-filter" :class="{ on: !list.params.value.group }" :aria-pressed="!list.params.value.group" @click="list.setFilter('group', '')">All</button>
          <button v-for="g in answer.options.groups" :key="g" type="button" class="erp-chip-filter" :class="{ on: list.params.value.group === g }" :aria-pressed="list.params.value.group === g" @click="list.setFilter('group', g)">{{ g }}</button>
        </div>
        <FilterBar :columns="3">
          <select class="erp-input" aria-label="Warehouse" :value="list.params.value.warehouse" @change="list.setFilter('warehouse', ($event.target as HTMLSelectElement).value)">
            <option value="">Warehouse: all</option>
            <option v-for="w in answer?.options.warehouses ?? []" :key="w" :value="w">{{ w }}</option>
          </select>
          <select class="erp-input" aria-label="Show" :value="list.params.value.show" @change="list.setFilter('show', ($event.target as HTMLSelectElement).value)">
            <option value="">Show: items with stock</option>
            <option value="all">Show: every item</option>
            <option value="low">Below reorder level only</option>
            <option value="out">Out of stock</option>
            <option value="notInErp">Not in ERP</option>
          </select>
        </FilterBar>
      </template>

      <DataList :rows="rows" :loading="list.loading.value" empty-text="No items match these filters.">
        <Column header="Item code" footer="Total">
          <template #body="{ data }: { data: BranchStockRow }">
            <RouterLink :to="{ path: '/core/stock/transactions', query: { item: data.itemCode } }" class="erp-link font-semibold whitespace-nowrap">{{ data.itemCode }}</RouterLink>
          </template>
        </Column>
        <Column header="Name" field="name" />
        <Column header="Group" field="group" />
        <Column v-for="w in answer?.warehouses ?? []" :key="w.code" :header="`${w.name} · ${w.code}`" class="erp-col-num" :footer="String(answer?.totals.byWarehouse[w.code] ?? 0)">
          <template #body="{ data }: { data: BranchStockRow }">{{ data.byWarehouse[w.code] ?? 0 }}</template>
        </Column>
        <Column header="On shelf" class="erp-col-num" :footer="String(answer?.totals.total ?? 0)">
          <template #body="{ data }: { data: BranchStockRow }"><span class="font-semibold">{{ data.total }}</span></template>
        </Column>
        <Column header="Reserved" class="erp-col-num" :footer="String(answer?.totals.reserved ?? 0)">
          <template #body="{ data }: { data: BranchStockRow }"><span :class="{ 'text-erp-subtle': !data.reserved }">{{ data.reserved }}</span></template>
        </Column>
        <Column header="Free" class="erp-col-num" :footer="String(answer?.totals.free ?? 0)">
          <template #body="{ data }: { data: BranchStockRow }">{{ data.free }}</template>
        </Column>
        <Column header="Reorder level" class="erp-col-num">
          <template #body="{ data }: { data: BranchStockRow }"><span class="text-erp-muted">{{ data.reorderLevel === null ? '—' : formatQty(data.reorderLevel) }}</span></template>
        </Column>
        <Column header="Stock">
          <template #body="{ data }: { data: BranchStockRow }"><StatusChip :status="data.state" :label="data.state === 'LOW' ? 'Below reorder level' : data.stateLabel" :group="data.stateGroup" /></template>
        </Column>
      </DataList>

      <template #footer>
        <div class="mt-auto flex items-center justify-end pt-2">
          <Pager v-if="answer" :page="answer.page" :page-size="answer.pageSize" :total="answer.total" @change="list.setPage" />
        </div>
      </template>
    </ListBox>
  </StockPage>
</template>
