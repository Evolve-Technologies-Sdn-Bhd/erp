<script setup lang="ts">
import { computed } from 'vue'
import Column from 'primevue/column'
import { Plus } from '@lucide/vue'
import DataList from '@/components/erp/DataList.vue'
import ListBox from '@/components/erp/ListBox.vue'
import RowMenu from '@/components/erp/RowMenu.vue'
import PageHeader from '@/components/erp/PageHeader.vue'
import Pager from '@/components/erp/Pager.vue'
import StatusChip from '@/components/erp/StatusChip.vue'
import StatusTabs from '@/components/erp/StatusTabs.vue'
import { useListPage } from '@/composables/useListPage'
import { useSession } from '@/composables/useSession'
import { formatDate } from '@/utils/format'
import { coreGiftEventsApi } from '../api/core'
import type { GiftEventListItem } from '../types'
import { loadCoreMenu } from '../inventoryMenu'
import { PACKAGE_STATUS_GROUP } from './packages'

void loadCoreMenu()

/** C24 · Gift Events: extra gifts on top of a package's own, for an offer period (7 Dec 2026). */
const { can } = useSession()
const list = useListPage({ filterKeys: [], fetch: coreGiftEventsApi.list })
const rows = computed(() => list.data.value?.items ?? [])
const paged = computed(() => (list.data.value?.total ?? 0) > (list.data.value?.pageSize ?? Infinity))
const TABS = [
  { key: 'all', label: 'All' },
  { key: 'running', label: 'Running' },
  { key: 'scheduled', label: 'Scheduled' },
  { key: 'ended', label: 'Ended' },
]
const runs = (e: GiftEventListItem) => `${formatDate(e.runsFrom)} – ${e.runsUntil ? formatDate(e.runsUntil) : 'no end'}`
</script>

<template>
  <section class="flex min-w-0 flex-col gap-3.5">
    <PageHeader title="Gift Events" subtitle="Extra free gifts for an offer period: with each package set, or once when the order reaches an amount; on Fair orders, the others, or all." />
    <StatusTabs :tabs="TABS" :counts="list.data.value?.statusCounts" :active="list.params.value.status" @select="list.setStatus" />
    <div class="flex items-center justify-between gap-3">
      <RouterLink v-if="can('core.price_list.edit')" to="/core/gift-events/new" class="erp-btn erp-btn-add"><Plus :size="14" :stroke-width="2.5" aria-hidden="true" />Add new gift event</RouterLink>
    </div>
    <ListBox>
      <DataList :rows="rows" :loading="list.loading.value" empty-text="No gift events yet.">
        <Column header="Code">
          <template #body="{ data }: { data: GiftEventListItem }">
            <RouterLink :to="`/core/gift-events/${data.id}`" class="erp-link font-semibold whitespace-nowrap">{{ data.code }}</RouterLink>
          </template>
        </Column>
        <Column header="Name" field="name" />
        <Column header="Gifts" field="giftsText" />
        <Column header="Gives">
          <template #body="{ data }: { data: GiftEventListItem }">{{ data.amountText ?? 'Each package set' }}</template>
        </Column>
        <Column header="For" field="appliesToLabel" />
        <Column header="Packages" field="packagesText" />
        <Column header="Runs">
          <template #body="{ data }: { data: GiftEventListItem }"><span class="whitespace-nowrap">{{ runs(data) }}</span></template>
        </Column>
        <Column header="Status">
          <template #body="{ data }: { data: GiftEventListItem }"><StatusChip :status="data.status" :label="data.statusLabel" :group="PACKAGE_STATUS_GROUP[data.status]" /></template>
        </Column>
        <Column header="" header-class="w-[56px]">
          <template #body="{ data }">
            <RowMenu :items="[{ label: 'Open', to: `/core/gift-events/${data.id}` }]" />
          </template>
        </Column>
      </DataList>
      <template #footer>
        <div v-if="paged" class="mt-auto flex items-center justify-end pt-2">
          <Pager v-if="list.data.value" :sizes="[5, 10, 25, 50]" :page="list.data.value.page" :page-size="list.data.value.pageSize" :total="list.data.value.total" @size="(n) => list.setFilters({ pageSize: String(n), page: undefined })" @change="list.setPage" />
        </div>
      </template>
    </ListBox>
  </section>
</template>
