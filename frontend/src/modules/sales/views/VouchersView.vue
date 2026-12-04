<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import Column from 'primevue/column'
import DatePicker from 'primevue/datepicker'
import { useConfirm } from 'primevue/useconfirm'
import { useToast } from 'primevue/usetoast'
import { ApiError } from '@/api/http'
import DataList from '@/components/erp/DataList.vue'
import ListBox from '@/components/erp/ListBox.vue'
import FilterBar from '@/components/erp/FilterBar.vue'
import FormField from '@/components/erp/FormField.vue'
import MoneyText from '@/components/erp/MoneyText.vue'
import NoticeBanner from '@/components/erp/NoticeBanner.vue'
import PageHeader from '@/components/erp/PageHeader.vue'
import Pager from '@/components/erp/Pager.vue'
import SideCard from '@/components/erp/SideCard.vue'
import StatusChip from '@/components/erp/StatusChip.vue'
import StatusTabs from '@/components/erp/StatusTabs.vue'
import { useListPage } from '@/composables/useListPage'
import { useSession } from '@/composables/useSession'
import { formatDate, formatRm } from '@/utils/format'
import { salesLookupsApi, salesVouchersApi } from '../api/sales'
import type { VoucherKind, VoucherRow } from '../types'

/**
 * S37 · Vouchers (phase 5): the list Sales Support keeps. Salespeople pick one on the order and never type an amount.
 * S40 · Cash Rebates (3 Dec 2026) is the same page for rebates, which always name their packages. Either may be limited
 * by area, by branch (both ticked: an order must match both) and to packages, whose price it then comes off.
 */
const route = useRoute()
const kind = computed<VoucherKind>(() => (route.name === 'sales-cash-rebates' ? 'REBATE' : 'VOUCHER'))
const isRebate = computed(() => kind.value === 'REBATE')
const toast = useToast()
const confirm = useConfirm()
const { today } = useSession()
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

const search = ref(list.params.value.q)
let timer: ReturnType<typeof setTimeout> | undefined
watch(search, (v) => {
  clearTimeout(timer)
  timer = setTimeout(() => list.setFilter('q', (v ?? '').trim()), 300)
})

// ── Add or change one ────────────────────────────────────────────────────────
const pad = (n: number) => String(n).padStart(2, '0')
const isoToDate = (iso: string) => (iso ? new Date(`${iso}T00:00:00`) : null)
const dateToIso = (value: unknown) => (value instanceof Date ? `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}` : '')
const editing = ref<VoucherRow | null>(null)
const form = reactive({
  voucherNo: '', description: '', amount: '', validFrom: '', validUntil: '', maxUses: '',
  byArea: false, areaCodes: [] as string[], byBranch: false, branchCodes: [] as string[], packageCodes: [] as string[],
})
/** What the limits pick from: areas with a short code, branches, and the packages running today. */
const areaChoices = ref<{ name: string; code: string }[]>([])
const branchChoices = ref<{ code: string; name: string }[]>([])
const packageChoices = ref<{ code: string; name: string }[]>([])
const packageToAdd = ref('')
onMounted(async () => {
  const [a, b, p] = await Promise.all([salesLookupsApi.areaCodes(), salesLookupsApi.branches(), salesLookupsApi.packages()])
  areaChoices.value = a.items
  branchChoices.value = b.items
  packageChoices.value = p.items.map((x) => ({ code: x.code, name: x.name }))
})
const toggle = (listOf: string[], code: string, on: boolean) => (on ? [...new Set([...listOf, code])] : listOf.filter((c) => c !== code))
function addPackage() {
  if (packageToAdd.value) form.packageCodes = [...new Set([...form.packageCodes, packageToAdd.value])]
  packageToAdd.value = ''
}
const limitsText = (v: VoucherRow) => [v.areaCodes && v.areaCodes.join(', '), v.branchCodes && v.branchCodes.join(', ')].filter(Boolean).join(' · ')
const errors = ref<Record<string, string>>({})
const saving = ref(false)

function startNew() {
  editing.value = null
  errors.value = {}
  Object.assign(form, { voucherNo: '', description: '', amount: '', validFrom: today.value, validUntil: '', maxUses: '', byArea: false, areaCodes: [], byBranch: false, branchCodes: [], packageCodes: [] })
}
// Vouchers and Cash Rebates share this page: moving between them keeps the page, so the list loads again.
watch(kind, () => {
  startNew()
  void list.reload()
})
watch(today, (t) => t && !form.validFrom && startNew(), { immediate: true })

function edit(v: VoucherRow) {
  editing.value = v
  errors.value = {}
  Object.assign(form, {
    voucherNo: v.voucherNo, description: v.description, amount: v.amount, validFrom: v.validFrom, validUntil: v.validUntil ?? '', maxUses: v.maxUses === null ? '' : String(v.maxUses),
    byArea: Boolean(v.areaCodes), areaCodes: v.areaCodes ?? [], byBranch: Boolean(v.branchCodes), branchCodes: v.branchCodes ?? [], packageCodes: v.packageCodes ?? [],
  })
}

async function save() {
  saving.value = true
  errors.value = {}
  const uses = form.maxUses.trim()
  const body = {
    voucherNo: form.voucherNo, description: form.description, amount: form.amount.trim(), validFrom: form.validFrom, validUntil: form.validUntil || null, maxUses: uses ? Number(uses) : null,
    kind: kind.value, areaCodes: form.byArea ? form.areaCodes : null, branchCodes: form.byBranch ? form.branchCodes : null, packageCodes: form.packageCodes.length ? form.packageCodes : null,
  }
  try {
    const v = editing.value ? await salesVouchersApi.update(editing.value.id, { ...body, version: editing.value.version }) : await salesVouchersApi.create(body)
    toast.add({ severity: 'success', summary: `${v.voucherNo} ${editing.value ? 'saved' : 'added'}`, detail: `${formatRm(v.amount)} off, ${v.statusLabel.toLowerCase()}.`, life: 3500 })
    startNew()
    await list.reload()
  } catch (error) {
    if (error instanceof ApiError) errors.value = error.fieldErrors
  } finally {
    saving.value = false
  }
}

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
      if (editing.value?.id === v.id) startNew()
      await list.reload()
    },
  })
}
</script>

<template>
  <div class="grid grow items-start gap-4" :class="canManage ? 'grid-cols-[minmax(0,1fr)_320px]' : ''">
    <section class="flex min-w-0 flex-col gap-3.5">
    <PageHeader :title="isRebate ? 'Cash Rebates' : 'Vouchers'" :subtitle="isRebate ? 'Rebates apply only to selected packages. Salespeople pick one on the order; the amount comes off the package before tax.' : 'What salespeople may take off an order. They pick one from this list; the amount is never typed.'" />
    <StatusTabs :tabs="TABS" :counts="list.data.value?.statusCounts" :active="list.params.value.status" @select="list.setStatus" />
    <NoticeBanner v-if="list.data.value && !list.data.value.on" kind="info">
        {{ isRebate ? 'Cash rebates are used with the voucher list.' : 'Vouchers are still typed on the order.' }} Turn on <em>Vouchers come from the voucher list</em> in Operation Policies › Sales Flow to use this list.
      </NoticeBanner>
    <ListBox open-filters>
      <template #filters>
        <FilterBar><input v-model="search" class="erp-input" :placeholder="isRebate ? 'Rebate code or name' : 'Voucher number or name'" :aria-label="isRebate ? 'Search rebate code or name' : 'Search voucher number or name'" /></FilterBar>
      </template>
      <DataList :rows="rows" :loading="list.loading.value" :empty-text="isRebate ? 'No cash rebates here.' : 'No vouchers here.'">
        <Column :header="isRebate ? 'Rebate' : 'Voucher'">
          <template #body="{ data }: { data: VoucherRow }"><div class="font-bold whitespace-nowrap">{{ data.voucherNo }}</div><div class="text-xs text-erp-muted">{{ data.description }}</div></template>
        </Column>
        <Column header="Off (RM)" class="erp-col-num"><template #body="{ data }: { data: VoucherRow }"><MoneyText :value="data.amount" /></template></Column>
        <Column header="From"><template #body="{ data }: { data: VoucherRow }"><span class="whitespace-nowrap">{{ formatDate(data.validFrom) }}</span></template></Column>
        <Column header="Until"><template #body="{ data }: { data: VoucherRow }"><span class="whitespace-nowrap" :class="{ 'text-erp-subtle': !data.validUntil }">{{ data.validUntil ? formatDate(data.validUntil) : 'No end' }}</span></template></Column>
        <Column :header="isRebate ? 'Eligible packages' : 'Packages'"><template #body="{ data }: { data: VoucherRow }"><span class="text-xs" :class="{ 'text-erp-subtle': !data.packageCodes }">{{ data.packageCodes?.join(', ') ?? 'Any order' }}</span></template></Column>
        <Column header="Area · branch"><template #body="{ data }: { data: VoucherRow }"><span class="text-xs" :class="{ 'text-erp-subtle': !limitsText(data) }">{{ limitsText(data) || 'All' }}</span></template></Column>
        <Column header="Uses"><template #body="{ data }: { data: VoucherRow }"><span class="erp-num whitespace-nowrap">{{ data.usesText }}</span></template></Column>
        <Column header="Status"><template #body="{ data }: { data: VoucherRow }"><StatusChip :status="data.status" :label="data.statusLabel" :group="GROUP[data.status]" /></template></Column>
        <Column v-if="canManage" header="">
          <template #body="{ data }: { data: VoucherRow }">
            <div class="flex justify-end gap-2">
              <button v-if="data.allowedActions.includes('edit')" type="button" class="erp-btn erp-btn-secondary h-[28px] px-2.5 text-xs" @click="edit(data)">Change</button>
              <button v-if="data.allowedActions.includes('end')" type="button" class="erp-btn erp-btn-secondary h-[28px] px-2.5 text-xs" @click="end(data)">End</button>
              <button v-if="data.allowedActions.includes('delete')" type="button" class="erp-btn erp-btn-danger h-[28px] px-2.5 text-xs" @click="remove(data)">Delete</button>
            </div>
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

    <div v-if="canManage" class="flex flex-col gap-4">
      <SideCard data-tour="vc:form" :title="editing ? `Change ${editing.voucherNo}` : isRebate ? 'Add Cash Rebate' : 'Add a voucher'">
        <div class="flex flex-col gap-3">
          <FormField :label="isRebate ? 'Rebate code' : 'Voucher number'" :error="errors.voucherNo" for="vc-no">
            <input id="vc-no" v-model="form.voucherNo" class="erp-input uppercase placeholder:normal-case" maxlength="30" :placeholder="isRebate ? 'e.g. CR-100' : 'e.g. CV-2611-50'" :aria-invalid="Boolean(errors.voucherNo)" />
          </FormField>
          <FormField label="Name on the order" :error="errors.description" for="vc-name">
            <input id="vc-name" v-model="form.description" class="erp-input" maxlength="100" :placeholder="isRebate ? 'e.g. Cash Rebate RM 100' : 'e.g. Cash voucher RM 50'" :aria-invalid="Boolean(errors.description)" />
          </FormField>
          <div class="grid grid-cols-2 gap-3">
            <FormField :label="isRebate ? 'Rebate amount (RM)' : 'Amount off (RM)'" :error="errors.amount" for="vc-amount">
              <input id="vc-amount" v-model="form.amount" class="erp-input text-right" inputmode="decimal" placeholder="50.00" :aria-invalid="Boolean(errors.amount)" />
            </FormField>
            <FormField label="Uses (optional)" :error="errors.maxUses" for="vc-uses">
              <input id="vc-uses" v-model="form.maxUses" class="erp-input text-right" inputmode="numeric" placeholder="No limit" :aria-invalid="Boolean(errors.maxUses)" />
            </FormField>
          </div>
          <div class="grid grid-cols-2 gap-3">
            <FormField label="From" :error="errors.validFrom" for="vc-from">
              <DatePicker input-id="vc-from" :model-value="isoToDate(form.validFrom)" date-format="d M yy" fluid class="erp-date" @update:model-value="form.validFrom = dateToIso($event)" />
            </FormField>
            <FormField label="Until (optional)" :error="errors.validUntil" for="vc-until">
              <DatePicker input-id="vc-until" :model-value="isoToDate(form.validUntil)" :min-date="isoToDate(form.validFrom) ?? undefined" date-format="d M yy" placeholder="No end" show-button-bar fluid class="erp-date" @update:model-value="form.validUntil = dateToIso($event)" />
            </FormField>
          </div>
          <FormField :label="isRebate ? 'Eligible packages' : 'Only with these packages (optional)'" :error="errors.packageCodes" for="vc-pkg">
            <div class="flex flex-col gap-2">
              <div v-if="form.packageCodes.length" class="flex flex-wrap gap-1.5">
                <span v-for="p in form.packageCodes" :key="p" class="inline-flex items-center gap-1 rounded-full bg-mod-light px-2.5 py-0.5 text-xs font-semibold text-mod-accent">
                  {{ p }}<button type="button" class="border-0 bg-transparent p-0 text-mod-accent" :aria-label="`Remove ${p}`" @click="form.packageCodes = form.packageCodes.filter((c) => c !== p)">×</button>
                </span>
              </div>
              <div class="flex gap-2">
                <select id="vc-pkg" v-model="packageToAdd" class="erp-input" :aria-invalid="Boolean(errors.packageCodes)">
                  <option value="">{{ packageChoices.length ? 'Pick a package' : 'No package is running' }}</option>
                  <option v-for="p in packageChoices.filter((x) => !form.packageCodes.includes(x.code))" :key="p.code" :value="p.code">{{ p.code }} · {{ p.name }}</option>
                </select>
                <button type="button" class="erp-btn erp-btn-secondary" :disabled="!packageToAdd" @click="addPackage">Add</button>
              </div>
              <span class="text-xs text-erp-muted">{{ form.packageCodes.length ? 'It comes off these packages, once per set.' : 'Empty: any order, off the whole order.' }}</span>
            </div>
          </FormField>
          <div class="flex flex-col gap-2 rounded-lg border border-erp-border px-3 py-2.5">
            <span class="text-xs font-semibold tracking-wide text-erp-muted uppercase">Limit by</span>
            <label class="flex items-center gap-2 text-[13px]"><input v-model="form.byArea" type="checkbox" /> Area</label>
            <div v-if="form.byArea" class="flex flex-wrap gap-1.5 pl-5">
              <label v-for="a in areaChoices" :key="a.code" class="inline-flex items-center gap-1 text-xs" :title="a.name">
                <input type="checkbox" :checked="form.areaCodes.includes(a.code)" @change="form.areaCodes = toggle(form.areaCodes, a.code, ($event.target as HTMLInputElement).checked)" />{{ a.code }}
              </label>
              <span v-if="!areaChoices.length" class="text-xs text-erp-muted">No area has a short code yet: add them in Core › Reference Lists › Areas.</span>
            </div>
            <span v-if="errors.areaCodes" class="text-xs text-note-error-text">{{ errors.areaCodes }}</span>
            <label class="flex items-center gap-2 text-[13px]"><input v-model="form.byBranch" type="checkbox" /> Branch</label>
            <div v-if="form.byBranch" class="flex max-h-[160px] flex-col gap-1 overflow-y-auto pl-5">
              <label v-for="b in branchChoices" :key="b.code" class="inline-flex items-center gap-1.5 text-xs">
                <input type="checkbox" :checked="form.branchCodes.includes(b.code)" @change="form.branchCodes = toggle(form.branchCodes, b.code, ($event.target as HTMLInputElement).checked)" />{{ b.name }}
              </label>
            </div>
            <span v-if="errors.branchCodes" class="text-xs text-note-error-text">{{ errors.branchCodes }}</span>
            <span class="text-xs text-erp-muted">{{ form.byArea && form.byBranch ? 'An order must match both the area and the branch.' : !form.byArea && !form.byBranch ? 'Untick both: every area and branch.' : 'The area is the order’s delivery area, else the customer’s.' }}</span>
          </div>
          <div class="flex justify-end gap-2">
            <button v-if="editing" type="button" class="erp-btn erp-btn-secondary" :disabled="saving" @click="startNew">Cancel</button>
            <button type="button" data-tour="vc:save" class="erp-btn erp-btn-add" :disabled="saving" @click="save">{{ editing ? 'Save changes' : isRebate ? 'Add Cash Rebate' : 'Add voucher' }}</button>
          </div>
        </div>
      </SideCard>
      <SideCard title="How it works">
        <p class="m-0 text-[13px] text-erp-subtle">The amount comes off before tax. An order's date must be within the dates, and it stops when the number of uses is reached; used on two sets of a package, it counts twice.</p>
        <p class="m-0 text-[13px] text-erp-subtle">Salespeople see the ones an order cannot take greyed out, with why. Vouchers and cash rebates can go on the same order.</p>
        <p class="m-0 text-[13px] text-erp-subtle">Once an order uses it, its {{ isRebate ? 'code' : 'number' }} and amount stay. End it and add a new one for the next month.</p>
      </SideCard>
    </div>
  </div>
</template>
