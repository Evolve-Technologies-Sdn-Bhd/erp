<script setup lang="ts">
import { computed, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import Column from 'primevue/column'
import { useConfirm } from 'primevue/useconfirm'
import { useToast } from 'primevue/usetoast'
import DataList from '@/components/erp/DataList.vue'
import ListBox from '@/components/erp/ListBox.vue'
import MoneyText from '@/components/erp/MoneyText.vue'
import NoticeBanner from '@/components/erp/NoticeBanner.vue'
import PageHeader from '@/components/erp/PageHeader.vue'
import Pager from '@/components/erp/Pager.vue'
import RowMenu from '@/components/erp/RowMenu.vue'
import StatusChip from '@/components/erp/StatusChip.vue'
import StatusTabs from '@/components/erp/StatusTabs.vue'
import { useListPage } from '@/composables/useListPage'
import { formatDate } from '@/utils/format'
import { salesVouchersApi } from '../api/sales'
import { Plus } from '@lucide/vue'
import type { VoucherKind, VoucherRow } from '../types'

/**
 * S37 · Vouchers (phase 5): the list Sales Support keeps. Salespeople pick one on the order and never type an amount.
 * S40 · Cash Rebates (3 Dec 2026) is the same page for rebates, which always name their packages. Either may be limited
 * by area, by branch (both ticked: an order must match both) and to packages, whose price it then comes off.
 * Since 8 Dec 2026 the list takes the full width; Add and Change open the voucher's own page (S41, S42), and a row's
 * actions are in its ⋯ menu, as on the other lists.
 */
const route = useRoute()
const router = useRouter()
const kind = computed<VoucherKind>(() => (route.name === 'sales-cash-rebates' ? 'REBATE' : 'VOUCHER'))
const isRebate = computed(() => kind.value === 'REBATE')
const toast = useToast()
const confirm = useConfirm()
const list = useListPage({ fetch: (q) => salesVouchersApi.list({ ...q, kind: kind.value }) })
const rows = computed(() => list.data.value?.items ?? [])
const canManage = computed(() => Boolean(list.data.value?.canManage))
const paged = computed(() => (list.data.value?.total ?? 0) > (list.data.value?.pageSize ?? Infinity))

const TABS = [
  { key: 'running', label: 'Running' },
  { key: 'scheduled', label: 'Scheduled' },
  { key: 'ended', label: 'Ended or used up' },
  { key: 'all', label: 'All' },
]
const GROUP: Record<VoucherRow['status'], 'done' | 'pending' | 'draft' | 'cancelled'> = { RUNNING: 'done', SCHEDULED: 'pending', USED_UP: 'draft', ENDED: 'cancelled' }


// ── Open one ────────────────────────────────────────────────────────────────
// Since 8 Dec 2026 a voucher opens on its own page (S41, S42), like the other forms.
const base = computed(() => (isRebate.value ? '/sales/settings/cash-rebates' : '/sales/settings/vouchers'))
const openNew = () => router.push(`${base.value}/new`)
const edit = (v: VoucherRow) => router.push(`${base.value}/${v.id}`)
const limitsText = (v: VoucherRow) => [v.areaCodes && v.areaCodes.join(', '), v.branchCodes && v.branchCodes.join(', ')].filter(Boolean).join(' · ')
// Vouchers and Cash Rebates share this page: moving between them keeps the page, so the list loads again.
watch(kind, () => void list.reload())

function end(v: VoucherRow) {
  confirm.require({
    header: `End ${v.voucherNo} today?`,
    message: 'Today is its last day. Orders that have it keep it.',
    acceptLabel: 'End it',
    rejectLabel: 'Keep it running',
    accept: async () => {
      await salesVouchersApi.end(v.id, v.version)
      toast.add({ severity: 'success', summary: `${v.voucherNo} ends today`, life: 3000 })
      await list.reload()
    },
  })
}

/** A row's ⋯ menu: only what the server allows on it. */
const actions = (v: VoucherRow) => [
  { label: v.allowedActions.includes('edit') ? 'Change' : 'Open', action: () => edit(v) },
  ...(v.allowedActions.includes('end') ? [{ label: 'End today', action: () => end(v) }] : []),
  ...(v.allowedActions.includes('delete') ? [{ label: 'Delete', action: () => remove(v), danger: true }] : []),
]

function remove(v: VoucherRow) {
  confirm.require({
    header: `Delete ${v.voucherNo}?`,
    message: 'No order uses it.',
    acceptLabel: 'Delete',
    rejectLabel: 'Keep it',
    acceptClass: 'p-button-danger',
    accept: async () => {
      await salesVouchersApi.remove(v.id, v.version)
      toast.add({ severity: 'success', summary: `${v.voucherNo} deleted`, life: 3000 })
      await list.reload()
    },
  })
}
</script>

<template>
  <section class="flex min-w-0 flex-col gap-3.5">
    <PageHeader :title="isRebate ? 'Cash Rebates' : 'Vouchers'" :subtitle="isRebate ? 'Rebates apply only to selected packages. Salespeople pick one on the order; the amount comes off the package before tax.' : 'What salespeople may take off an order. They pick one from this list; the amount is never typed.'">
      <template v-if="canManage" #actions>
        <button type="button" data-tour="vc:add" class="erp-btn erp-btn-add" @click="openNew"><Plus :size="14" :stroke-width="2.5" aria-hidden="true" />{{ isRebate ? 'Add cash rebate' : 'Add voucher' }}</button>
      </template>
    </PageHeader>
    <StatusTabs :tabs="TABS" :counts="list.data.value?.statusCounts" :active="list.params.value.status" @select="list.setStatus" />
    <NoticeBanner v-if="list.data.value && !list.data.value.on" kind="info">
      {{ isRebate ? 'Cash rebates are used with the voucher list.' : 'Vouchers are still typed on the order.' }} Turn on <em>Vouchers come from the voucher list</em> in Operation Policies › Sales Flow to use this list.
    </NoticeBanner>
    <ListBox :placeholder="isRebate ? 'Search rebate code or name' : 'Search voucher number or name'">
      <DataList :rows="rows" :loading="list.loading.value" :empty-text="isRebate ? 'No cash rebates here.' : 'No vouchers here.'">
        <Column :header="isRebate ? 'Rebate' : 'Voucher'">
          <template #body="{ data }: { data: VoucherRow }">
            <RouterLink :to="`${base}/${data.id}`" class="erp-link font-bold whitespace-nowrap">{{ data.voucherNo }}</RouterLink>
            <div class="text-xs text-erp-muted">{{ data.description }}</div>
          </template>
        </Column>
        <Column header="Off (RM)" class="erp-col-num"><template #body="{ data }: { data: VoucherRow }"><MoneyText :value="data.amount" /></template></Column>
        <Column header="From"><template #body="{ data }: { data: VoucherRow }"><span class="whitespace-nowrap">{{ formatDate(data.validFrom) }}</span></template></Column>
        <Column header="Until"><template #body="{ data }: { data: VoucherRow }"><span class="whitespace-nowrap" :class="{ 'text-erp-subtle': !data.validUntil }">{{ data.validUntil ? formatDate(data.validUntil) : 'No end' }}</span></template></Column>
        <Column :header="isRebate ? 'Eligible packages' : 'Packages'">
          <template #body="{ data }: { data: VoucherRow }">
            <span v-if="!data.packageCodes?.length" class="text-xs text-erp-subtle">Any order</span>
            <div v-else class="flex max-w-[340px] flex-wrap items-center gap-1" :title="data.packageCodes.join('\n')">
              <span class="rounded-full bg-mod-light px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap text-mod-accent">{{ data.packageCodes.length }} package{{ data.packageCodes.length === 1 ? '' : 's' }}</span>
              <span class="truncate text-xs text-erp-subtle">{{ data.packageCodes.slice(0, 2).join(', ') }}{{ data.packageCodes.length > 2 ? ` +${data.packageCodes.length - 2} more` : '' }}</span>
            </div>
          </template>
        </Column>
        <Column header="Area · branch"><template #body="{ data }: { data: VoucherRow }"><span class="text-xs" :class="{ 'text-erp-subtle': !limitsText(data) }">{{ limitsText(data) || 'All' }}</span></template></Column>
        <Column header="Uses"><template #body="{ data }: { data: VoucherRow }"><span class="erp-num whitespace-nowrap">{{ data.usesText }}</span></template></Column>
        <Column header="Status"><template #body="{ data }: { data: VoucherRow }"><StatusChip :status="data.status" :label="data.statusLabel" :group="GROUP[data.status]" /></template></Column>
        <Column header="" header-class="w-[56px]">
          <template #body="{ data }: { data: VoucherRow }">
            <RowMenu :items="canManage ? actions(data) : [{ label: 'Open', action: () => edit(data) }]" :name="data.voucherNo" />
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
