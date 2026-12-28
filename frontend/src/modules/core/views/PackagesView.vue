<script setup lang="ts">
import { computed } from 'vue'
import Column from 'primevue/column'
import { Plus } from '@lucide/vue'
import AuthImage from '@/components/erp/AuthImage.vue'
import DataList from '@/components/erp/DataList.vue'
import FilterSelect from '@/components/erp/FilterSelect.vue'
import ListBox from '@/components/erp/ListBox.vue'
import RowMenu from '@/components/erp/RowMenu.vue'
import PageHeader from '@/components/erp/PageHeader.vue'
import Pager from '@/components/erp/Pager.vue'
import StatusChip from '@/components/erp/StatusChip.vue'
import StatusTabs from '@/components/erp/StatusTabs.vue'
import { useListPage } from '@/composables/useListPage'
import { useSession } from '@/composables/useSession'
import { formatDate, formatMoney } from '@/utils/format'
import { corePackagesApi } from '../api/core'
import type { PackageListItem } from '../types'
import { coreInventoryMenu, loadCoreMenu } from '../inventoryMenu'
import { PACKAGE_STATUS_GROUP } from './packages'

void loadCoreMenu()


/** C15 · List of Packages (CorePackages.html) */
const { can } = useSession()
const list = useListPage({ filterKeys: ['category'], fetch: corePackagesApi.list })
/** The category filter (28 Dec 2026): the active categories and any a package still has, and the packages with none. */
const categoryOptions = computed(() => [...(list.data.value?.categories ?? []).map((c) => ({ value: c, label: c })), { value: '-', label: 'No category' }])
const category = computed(() => String(list.params.value.category ?? ''))
const setCategory = (v: string) => list.setFilters({ category: v || undefined, page: undefined })
const rows = computed(() => list.data.value?.items ?? [])
const paged = computed(() => (list.data.value?.total ?? 0) > (list.data.value?.pageSize ?? Infinity))
const TABS = [
  { key: 'all', label: 'All' },
  { key: 'running', label: 'Running' },
  { key: 'scheduled', label: 'Scheduled' },
  { key: 'ended', label: 'Ended' },
]
const runs = (p: PackageListItem) => `${formatDate(p.runsFrom)} – ${p.endedOn ? formatDate(p.endedOn) : p.runsUntil ? formatDate(p.runsUntil) : 'no end'}`
</script>

<template>
  <section class="flex min-w-0 flex-col gap-3.5">
    <PageHeader title="List of Packages" subtitle="Several items sold together at one price, with a free gift the customer chooses. Sales adds a package to an order as one line." />
    <StatusTabs :tabs="TABS" :counts="list.data.value?.statusCounts" :active="list.params.value.status" @select="list.setStatus" />
    <div class="flex items-center justify-between gap-3">
      <RouterLink v-if="can('core.price_list.edit')" to="/core/packages/new" data-tour="core:new" class="erp-btn erp-btn-add"><Plus :size="14" :stroke-width="2.5" aria-hidden="true" />Add new package</RouterLink>
      <span v-else />
      <FilterSelect class="w-[260px]" label="Category" all="all" :model-value="category" :options="categoryOptions" @update:model-value="setCategory" />
    </div>
    <ListBox>
      <DataList :rows="rows" :loading="list.loading.value" empty-text="No packages yet.">
      <Column header="Picture">
        <template #body="{ data }: { data: PackageListItem }">
          <div class="h-[42px] w-[56px] overflow-hidden rounded border border-erp-border"><AuthImage :src="data.pictureUrl" :alt="data.name" /></div>
        </template>
      </Column>
      <Column header="Code">
        <template #body="{ data }: { data: PackageListItem }">
          <RouterLink :to="`/core/packages/${data.id}`" class="erp-link font-semibold whitespace-nowrap">{{ data.code }}</RouterLink>
        </template>
      </Column>
      <Column header="Name" field="name" />
      <Column header="Category">
        <template #body="{ data }: { data: PackageListItem }"><span v-if="data.category">{{ data.category }}</span><span v-else class="text-erp-muted">—</span></template>
      </Column>
      <Column header="Items" field="itemsText" />
      <!-- A client (30 Nov 2026) left Normal value out: their package list shows the price and what the customer saves. -->
      <Column v-if="!coreInventoryMenu()" header="Normal value" class="erp-col-num">
        <template #body="{ data }: { data: PackageListItem }">{{ formatMoney(data.normalValue) }}</template>
      </Column>
      <Column header="Package price" class="erp-col-num">
        <template #body="{ data }: { data: PackageListItem }">{{ formatMoney(data.packagePrice) }}</template>
      </Column>
      <Column header="Saves" class="erp-col-num">
        <template #body="{ data }: { data: PackageListItem }">{{ data.saves === null ? '—' : formatMoney(data.saves) }}</template>
      </Column>
      <Column header="Free gift" field="giftText" />
      <Column header="Runs">
        <template #body="{ data }: { data: PackageListItem }"><span class="whitespace-nowrap">{{ runs(data) }}</span></template>
      </Column>
      <Column header="Orders" field="orders" class="erp-col-num" />
      <Column header="Status">
        <template #body="{ data }: { data: PackageListItem }"><StatusChip :status="data.status" :label="data.statusLabel" :group="PACKAGE_STATUS_GROUP[data.status]" /></template>
      </Column>
          <Column header="" header-class="w-[56px]">
        <template #body="{ data }">
          <RowMenu :items="[{ label: 'Open', to: `/core/packages/${data.id}` }]" />
        </template>
      </Column>
    </DataList>
      <template #footer>
        <div v-if="paged" class="mt-auto flex items-center justify-end pt-2">
      <Pager :sizes="[5, 10, 25, 50]" @size="(n) => list.setFilters({ pageSize: String(n), page: undefined })" v-if="list.data.value" :page="list.data.value.page" :page-size="list.data.value.pageSize" :total="list.data.value.total" @change="list.setPage" />
    </div>
      </template>
    </ListBox>
  </section>
</template>
