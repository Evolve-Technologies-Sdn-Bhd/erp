<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import DatePicker from 'primevue/datepicker'
import { useConfirm } from 'primevue/useconfirm'
import { useToast } from 'primevue/usetoast'
import { Lock, Search } from '@lucide/vue'
import { ApiError } from '@/api/http'
import ActivityList from '@/components/erp/ActivityList.vue'
import FormField from '@/components/erp/FormField.vue'
import NoticeBanner from '@/components/erp/NoticeBanner.vue'
import PageHeader from '@/components/erp/PageHeader.vue'
import SideCard from '@/components/erp/SideCard.vue'
import StatusChip from '@/components/erp/StatusChip.vue'
import { usePageCrumb } from '@/composables/usePageCrumb'
import { useSession } from '@/composables/useSession'
import { formatDate, formatRm } from '@/utils/format'
import { salesLookupsApi, salesVouchersApi } from '../api/sales'
import type { ActivityItem, VoucherKind, VoucherRow } from '../types'

/**
 * S41 · Voucher and S42 · Cash rebate (8 Dec 2026, the user's choice): one voucher or rebate on its own page, like the
 * other forms: its sections in cards, Save at the top, and a summary with its activity at the side. The list (S37, S40)
 * opens it; saving goes back to the list.
 */
const route = useRoute()
const router = useRouter()
const toast = useToast()
const confirm = useConfirm()
const setCrumb = usePageCrumb()
const { today, can } = useSession()

const kind = computed<VoucherKind>(() => (String(route.name).includes('rebate') ? 'REBATE' : 'VOUCHER'))
const isRebate = computed(() => kind.value === 'REBATE')
const listPath = computed(() => (isRebate.value ? '/sales/settings/cash-rebates?status=running' : '/sales/settings/vouchers?status=running'))
const id = computed(() => String(route.params.id))
const isNew = computed(() => id.value === 'new')

const GROUP: Record<VoucherRow['status'], 'done' | 'pending' | 'draft' | 'cancelled'> = { RUNNING: 'done', SCHEDULED: 'pending', USED_UP: 'draft', ENDED: 'cancelled' }
const pad = (n: number) => String(n).padStart(2, '0')
const isoToDate = (iso: string) => (iso ? new Date(`${iso}T00:00:00`) : null)
const dateToIso = (value: unknown) => (value instanceof Date ? `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}` : '')

const voucher = ref<(VoucherRow & { activity?: ActivityItem[] }) | null>(null)
const loading = ref(true)
const saving = ref(false)
const errors = ref<Record<string, string>>({})
const form = reactive({
  voucherNo: '', description: '', amount: '', validFrom: '', validUntil: '', maxUses: '',
  byArea: false, areaCodes: [] as string[], byBranch: false, branchCodes: [] as string[], packageCodes: [] as string[],
})
/** What the limits pick from: areas with a short code, branches, and the packages running today. */
const areaChoices = ref<{ name: string; code: string }[]>([])
const branchChoices = ref<{ code: string; name: string }[]>([])
const packageChoices = ref<{ code: string; name: string; category: string | null; price: string }[]>([])
/** The package chooser: search, a category, and only the ticked ones. */
const pkgSearch = ref('')
const pkgCategory = ref('')
const pkgPickedOnly = ref(false)

const canManage = computed(() => can('sales.voucher.manage'))
const allowed = (a: 'edit' | 'end' | 'delete') => Boolean(voucher.value?.allowedActions.includes(a))
const editable = computed(() => (isNew.value ? canManage.value : allowed('edit')))

function fill(v: VoucherRow | null) {
  Object.assign(
    form,
    v
      ? {
          voucherNo: v.voucherNo, description: v.description, amount: v.amount, validFrom: v.validFrom, validUntil: v.validUntil ?? '', maxUses: v.maxUses === null ? '' : String(v.maxUses),
          byArea: Boolean(v.areaCodes), areaCodes: v.areaCodes ?? [], byBranch: Boolean(v.branchCodes), branchCodes: v.branchCodes ?? [], packageCodes: v.packageCodes ?? [],
        }
      : { voucherNo: '', description: '', amount: '', validFrom: today.value, validUntil: '', maxUses: '', byArea: false, areaCodes: [], byBranch: false, branchCodes: [], packageCodes: [] },
  )
  errors.value = {}
}

onMounted(async () => {
  try {
    const [a, b, p, v] = await Promise.all([
      salesLookupsApi.areaCodes(),
      salesLookupsApi.branches(),
      salesLookupsApi.packages(),
      isNew.value ? Promise.resolve(null) : salesVouchersApi.get(id.value),
    ])
    areaChoices.value = a.items
    branchChoices.value = b.items
    packageChoices.value = p.items.map((x) => ({ code: x.code, name: x.name, category: x.category, price: x.price }))
    voucher.value = v
    fill(v)
    setCrumb(v?.voucherNo ?? (isRebate.value ? 'New cash rebate' : 'New voucher'))
  } finally {
    loading.value = false
  }
})

const toggle = (listOf: string[], code: string, on: boolean) => (on ? [...new Set([...listOf, code])] : listOf.filter((c) => c !== code))

/** Every package the chooser shows: those running today, then any already named that no longer runs. */
const allPackages = computed(() => {
  const running = packageChoices.value.map((p) => ({ ...p, running: true }))
  const gone = form.packageCodes.filter((c) => !packageChoices.value.some((p) => p.code === c)).map((code) => ({ code, name: '', category: null, price: '', running: false }))
  return [...gone, ...running]
})
const categories = computed(() => {
  const counts = new Map<string, number>()
  for (const p of packageChoices.value) counts.set(p.category ?? 'Other', (counts.get(p.category ?? 'Other') ?? 0) + 1)
  return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([name, count]) => ({ name, count, picked: packageChoices.value.filter((p) => (p.category ?? 'Other') === name && form.packageCodes.includes(p.code)).length }))
})
const shownPackages = computed(() => {
  const words = pkgSearch.value.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return allPackages.value.filter((p) => {
    if (pkgPickedOnly.value && !form.packageCodes.includes(p.code)) return false
    if (pkgCategory.value && (p.category ?? 'Other') !== pkgCategory.value) return false
    const text = `${p.code} ${p.name} ${p.category ?? ''}`.toLowerCase()
    return words.every((w) => text.includes(w))
  })
})
const allShownPicked = computed(() => shownPackages.value.length > 0 && shownPackages.value.every((p) => form.packageCodes.includes(p.code)))
function pickShown(on: boolean) {
  const codes = shownPackages.value.map((p) => p.code)
  form.packageCodes = on ? [...new Set([...form.packageCodes, ...codes])] : form.packageCodes.filter((c) => !codes.includes(c))
}
/** The price after the amount comes off, in sen, so no float maths; null when it cannot be worked out. */
function afterAmount(price: string): { text: string; bad: boolean } | null {
  const toSen = (s: string) => (/^\d+(\.\d{1,2})?$/.test(s.trim()) ? Math.round(Number(s.trim()) * 100) : null)
  const p = toSen(price)
  const a = toSen(form.amount)
  if (p === null || a === null || a === 0) return null
  const left = p - a
  return { text: left > 0 ? formatRm((left / 100).toFixed(2)) : 'RM 0.00', bad: left <= 0 }
}

/** The summary at the side, as typed. */
const appliesText = computed(() => {
  const parts = [form.packageCodes.length ? `${form.packageCodes.length} package${form.packageCodes.length === 1 ? '' : 's'}` : 'Any order']
  if (form.byArea) parts.push(form.areaCodes.length ? `areas ${form.areaCodes.join(', ')}` : 'no area picked')
  if (form.byBranch) parts.push(form.branchCodes.length ? `${form.branchCodes.length} branch${form.branchCodes.length === 1 ? '' : 'es'}` : 'no branch picked')
  return parts.join(' · ')
})
const periodText = computed(() => `${form.validFrom ? formatDate(form.validFrom) : '—'} – ${form.validUntil ? formatDate(form.validUntil) : 'no end'}`)

async function save() {
  saving.value = true
  errors.value = {}
  const uses = form.maxUses.trim()
  const body = {
    voucherNo: form.voucherNo, description: form.description, amount: form.amount.trim(), validFrom: form.validFrom, validUntil: form.validUntil || null, maxUses: uses ? Number(uses) : null,
    kind: kind.value, areaCodes: form.byArea ? form.areaCodes : null, branchCodes: form.byBranch ? form.branchCodes : null, packageCodes: form.packageCodes.length ? form.packageCodes : null,
  }
  try {
    const v = voucher.value ? await salesVouchersApi.update(voucher.value.id, { ...body, version: voucher.value.version }) : await salesVouchersApi.create(body)
    toast.add({ severity: 'success', summary: `${v.voucherNo} ${voucher.value ? 'saved' : 'added'}`, detail: `${formatRm(v.amount)} off, ${v.statusLabel.toLowerCase()}.`, life: 3500 })
    await router.push(listPath.value)
  } catch (error) {
    if (error instanceof ApiError) errors.value = error.fieldErrors
  } finally {
    saving.value = false
  }
}

function end() {
  const v = voucher.value!
  confirm.require({
    header: `End ${v.voucherNo} today?`,
    message: 'Today is its last day. Orders that have it keep it.',
    acceptLabel: 'End it',
    rejectLabel: 'Keep it running',
    accept: async () => {
      await salesVouchersApi.end(v.id, v.version)
      toast.add({ severity: 'success', summary: `${v.voucherNo} ends today`, life: 3000 })
      voucher.value = await salesVouchersApi.get(v.id)
      fill(voucher.value)
    },
  })
}

function remove() {
  const v = voucher.value!
  confirm.require({
    header: `Delete ${v.voucherNo}?`,
    message: 'No order uses it.',
    acceptLabel: 'Delete',
    rejectLabel: 'Keep it',
    acceptClass: 'p-button-danger',
    accept: async () => {
      await salesVouchersApi.remove(v.id, v.version)
      toast.add({ severity: 'success', summary: `${v.voucherNo} deleted`, life: 3000 })
      await router.push(listPath.value)
    },
  })
}
</script>

<template>
  <div v-if="loading" class="erp-card px-6 py-10 text-center text-[13px] text-erp-muted">Loading…</div>

  <template v-else>
    <PageHeader
      :title="isNew ? (isRebate ? 'New cash rebate' : 'New voucher') : `${isRebate ? 'Cash rebate' : 'Voucher'} ${voucher?.voucherNo ?? ''}`"
      :subtitle="isNew ? 'Salespeople pick it on the order; the amount is never typed. The ' + (isRebate ? 'code' : 'number') + ' cannot change after saving.' : (voucher?.description ?? '')"
      document
    >
      <template #chip>
        <StatusChip v-if="voucher" :status="voucher.status" :label="voucher.statusLabel" :group="GROUP[voucher.status]" />
        <StatusChip v-else status="DRAFT" label="New" />
      </template>
      <template #actions>
        <RouterLink :to="listPath" class="erp-btn erp-btn-secondary">{{ editable ? 'Cancel' : 'Back' }}</RouterLink>
        <button v-if="voucher && allowed('delete')" type="button" class="erp-btn erp-btn-delete" :disabled="saving" @click="remove">Delete</button>
        <button v-if="voucher && allowed('end')" type="button" class="erp-btn erp-btn-secondary" :disabled="saving" @click="end">End today</button>
        <button v-if="editable" type="button" data-tour="vc:save" class="erp-btn erp-btn-primary" :disabled="saving" @click="save">{{ isNew ? (isRebate ? 'Add cash rebate' : 'Add voucher') : 'Save changes' }}</button>
      </template>
    </PageHeader>

    <NoticeBanner v-if="voucher && !editable" kind="info">{{ voucher.status === 'ENDED' || voucher.status === 'USED_UP' ? 'It has ended, so it is kept as it was.' : 'Once an order uses it, its number and amount stay.' }}</NoticeBanner>

    <div class="grid grow items-start gap-4 grid-cols-[minmax(0,1fr)_320px]">
      <div data-tour="vc:form" class="flex min-w-0 flex-col gap-4">
        <!-- The voucher -->
        <section class="erp-card flex flex-col gap-3.5 px-[18px] py-4">
          <h2 class="m-0 text-[15px] font-bold">{{ isRebate ? 'Rebate' : 'Voucher' }}</h2>
          <div class="grid grid-cols-3 gap-x-[18px] gap-y-3.5">
            <FormField v-if="isNew" :label="isRebate ? 'Rebate code' : 'Voucher number'" :error="errors.voucherNo" for="vc-no">
              <input id="vc-no" v-model="form.voucherNo" class="erp-input uppercase placeholder:normal-case" maxlength="30" :placeholder="isRebate ? 'e.g. CR-100' : 'e.g. CV-2611-50'" :aria-invalid="Boolean(errors.voucherNo)" />
            </FormField>
            <div v-else class="flex min-w-0 flex-col gap-1.5 text-xs font-medium text-erp-muted">
              <span class="flex justify-between gap-2">
                <label for="vc-no">{{ isRebate ? 'Rebate code' : 'Voucher number' }}</label>
                <span class="inline-flex items-center gap-1.5"><Lock :size="12" aria-hidden="true" />Never changes</span>
              </span>
              <div id="vc-no" class="erp-input-ro">{{ form.voucherNo }}</div>
            </div>
            <FormField label="Name on the order" :error="errors.description" for="vc-name" class="col-span-2">
              <input id="vc-name" v-model="form.description" class="erp-input" maxlength="100" :disabled="!editable" :placeholder="isRebate ? 'e.g. Cash Rebate RM 100' : 'e.g. Cash voucher RM 50'" :aria-invalid="Boolean(errors.description)" />
            </FormField>
          </div>
        </section>

        <!-- Amount, uses and dates -->
        <section class="erp-card flex flex-col gap-3.5 px-[18px] py-4">
          <h2 class="m-0 text-[15px] font-bold">Amount and dates</h2>
          <div class="grid grid-cols-4 gap-x-[18px] gap-y-3.5">
            <FormField :label="isRebate ? 'Rebate amount (RM)' : 'Amount off (RM)'" :error="errors.amount" for="vc-amount">
              <input id="vc-amount" v-model="form.amount" class="erp-input text-right" inputmode="decimal" placeholder="50.00" :disabled="!editable" :aria-invalid="Boolean(errors.amount)" />
            </FormField>
            <FormField label="Orders (optional)" :error="errors.maxUses" for="vc-uses">
              <input id="vc-uses" v-model="form.maxUses" class="erp-input text-right" inputmode="numeric" placeholder="No limit" :disabled="!editable" :aria-invalid="Boolean(errors.maxUses)" />
            </FormField>
            <FormField label="From" :error="errors.validFrom" for="vc-from">
              <DatePicker v-if="editable" input-id="vc-from" :model-value="isoToDate(form.validFrom)" date-format="d M yy" fluid class="erp-date" @update:model-value="form.validFrom = dateToIso($event)" />
              <div v-else class="erp-input-ro">{{ formatDate(form.validFrom) }}</div>
            </FormField>
            <FormField label="Until (optional)" :error="errors.validUntil" for="vc-until">
              <DatePicker v-if="editable" input-id="vc-until" :model-value="isoToDate(form.validUntil)" :min-date="isoToDate(form.validFrom) ?? undefined" date-format="d M yy" placeholder="No end" show-button-bar fluid class="erp-date" @update:model-value="form.validUntil = dateToIso($event)" @clear-click="form.validUntil = ''" />
              <div v-else class="erp-input-ro">{{ form.validUntil ? formatDate(form.validUntil) : 'No end' }}</div>
            </FormField>
          </div>
          <p class="m-0 text-xs text-erp-muted">The amount comes off before tax. An order's date must be within the dates; it stops when the number of orders is reached, and two sets of a package count twice.</p>
        </section>

        <!-- Where it applies -->
        <section class="erp-card flex flex-col gap-3.5 px-[18px] py-4">
          <h2 class="m-0 text-[15px] font-bold">Where it applies</h2>
          <div class="flex flex-col gap-2">
            <div class="flex flex-wrap items-baseline justify-between gap-2">
              <label for="vc-pkg" class="text-xs font-medium text-erp-muted">{{ isRebate ? 'Eligible packages' : 'Only with these packages (optional)' }}</label>
              <span class="text-xs" :class="form.packageCodes.length ? 'font-semibold text-mod-accent' : 'text-erp-muted'">
                {{ form.packageCodes.length ? `${form.packageCodes.length} of ${packageChoices.length} packages picked` : isRebate ? 'Pick at least one package' : 'None picked: any order, off the whole order' }}
                <button v-if="editable && form.packageCodes.length" type="button" class="ml-2 border-0 bg-transparent p-0 text-xs text-erp-muted underline" @click="form.packageCodes = []">Clear</button>
              </span>
            </div>

            <div class="pkc" :class="{ 'pkc-error': errors.packageCodes }">
              <!-- Find -->
              <div class="flex flex-wrap items-center gap-2 border-b border-erp-border px-3 py-2.5">
                <div class="relative min-w-55 flex-1">
                  <Search :size="14" class="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-erp-muted" aria-hidden="true" />
                  <input id="vc-pkg" v-model="pkgSearch" class="erp-input pl-8" placeholder="Search package code, name or category" :aria-invalid="Boolean(errors.packageCodes)" />
                </div>
                <label class="inline-flex items-center gap-1.5 text-xs font-medium"><input v-model="pkgPickedOnly" type="checkbox" /> Picked only</label>
              </div>
              <div v-if="categories.length > 1" class="flex flex-wrap gap-1.5 border-b border-erp-border px-3 py-2">
                <button type="button" class="pkc-chip" :class="{ on: !pkgCategory }" @click="pkgCategory = ''">All <span>{{ packageChoices.length }}</span></button>
                <button v-for="c in categories" :key="c.name" type="button" class="pkc-chip" :class="{ on: pkgCategory === c.name }" @click="pkgCategory = c.name">
                  {{ c.name }} <span>{{ c.picked ? `${c.picked}/${c.count}` : c.count }}</span>
                </button>
              </div>

              <!-- The packages -->
              <div class="pkc-head">
                <label class="inline-flex items-center gap-2">
                  <input type="checkbox" :disabled="!editable || !shownPackages.length" :checked="allShownPicked" :aria-label="allShownPicked ? 'Untick every package shown' : 'Tick every package shown'" @change="pickShown(($event.target as HTMLInputElement).checked)" />
                  Package
                </label>
                <span>Category</span>
                <span class="text-right">Price</span>
                <span class="text-right">{{ isRebate ? 'After rebate' : 'After voucher' }}</span>
              </div>
              <div class="max-h-90 overflow-y-auto">
                <label v-for="p in shownPackages" :key="p.code" class="pkc-row" :class="{ picked: form.packageCodes.includes(p.code) }">
                  <span class="flex min-w-0 items-center gap-2">
                    <input type="checkbox" :disabled="!editable" :checked="form.packageCodes.includes(p.code)" @change="form.packageCodes = toggle(form.packageCodes, p.code, ($event.target as HTMLInputElement).checked)" />
                    <span class="min-w-0">
                      <span class="block truncate font-semibold">{{ p.code }}</span>
                      <span class="block truncate text-xs text-erp-muted">{{ p.running ? p.name : 'Not running today' }}</span>
                    </span>
                  </span>
                  <span class="truncate text-xs text-erp-subtle">{{ p.category ?? '—' }}</span>
                  <span class="erp-num text-right">{{ p.price ? formatRm(p.price) : '—' }}</span>
                  <span class="erp-num text-right" :class="afterAmount(p.price)?.bad ? 'font-semibold text-note-error-text' : 'text-erp-subtle'" :title="afterAmount(p.price)?.bad ? 'The amount is the whole price or more' : undefined">{{ afterAmount(p.price)?.text ?? '—' }}</span>
                </label>
                <div v-if="!shownPackages.length" class="px-3 py-6 text-center text-[13px] text-erp-muted">
                  {{ !packageChoices.length ? 'No package is running today.' : pkgPickedOnly && !form.packageCodes.length ? 'Nothing picked yet.' : 'No package matches.' }}
                </div>
              </div>
            </div>
            <span v-if="errors.packageCodes" class="text-xs text-note-error-text">{{ errors.packageCodes }}</span>
            <span class="text-xs text-erp-muted">{{ form.packageCodes.length ? 'It comes off these packages, once per set, before tax.' : 'Empty: any order, off the whole order.' }}</span>
          </div>

          <div class="grid grid-cols-2 gap-4">
            <div class="flex flex-col gap-2 rounded-lg border border-erp-border px-3 py-2.5">
              <label class="flex items-center gap-2 text-[13px] font-semibold"><input v-model="form.byArea" type="checkbox" :disabled="!editable" /> Only some areas</label>
              <div v-if="form.byArea" class="flex flex-wrap gap-x-3 gap-y-1.5 pl-5">
                <label v-for="a in areaChoices" :key="a.code" class="inline-flex items-center gap-1 text-xs" :title="a.name">
                  <input type="checkbox" :disabled="!editable" :checked="form.areaCodes.includes(a.code)" @change="form.areaCodes = toggle(form.areaCodes, a.code, ($event.target as HTMLInputElement).checked)" />{{ a.code }}
                </label>
                <span v-if="!areaChoices.length" class="text-xs text-erp-muted">No area has a short code yet: add them in Core › Reference Lists › Areas.</span>
              </div>
              <span v-if="errors.areaCodes" class="text-xs text-note-error-text">{{ errors.areaCodes }}</span>
              <span class="text-xs text-erp-muted">The order's delivery area, else the customer's.</span>
            </div>
            <div class="flex flex-col gap-2 rounded-lg border border-erp-border px-3 py-2.5">
              <label class="flex items-center gap-2 text-[13px] font-semibold"><input v-model="form.byBranch" type="checkbox" :disabled="!editable" /> Only some branches</label>
              <div v-if="form.byBranch" class="flex max-h-[200px] flex-col gap-1 overflow-y-auto pl-5">
                <label v-for="b in branchChoices" :key="b.code" class="inline-flex items-center gap-1.5 text-xs">
                  <input type="checkbox" :disabled="!editable" :checked="form.branchCodes.includes(b.code)" @change="form.branchCodes = toggle(form.branchCodes, b.code, ($event.target as HTMLInputElement).checked)" />{{ b.name }}
                </label>
              </div>
              <span v-if="errors.branchCodes" class="text-xs text-note-error-text">{{ errors.branchCodes }}</span>
            </div>
          </div>
          <p class="m-0 text-xs text-erp-muted">{{ form.byArea && form.byBranch ? 'An order must match both the area and the branch.' : !form.byArea && !form.byBranch ? 'Neither ticked: every area and branch.' : 'Only orders that match can take it.' }}</p>
        </section>
      </div>

      <!-- Summary and activity -->
      <div class="flex flex-col gap-4">
        <SideCard title="Summary">
          <div class="flex flex-col gap-3 text-[13px]">
            <div>
              <div class="text-xs text-erp-muted">{{ isRebate ? 'Rebate' : 'Amount off' }}</div>
              <div class="erp-num text-[26px] font-bold">{{ form.amount ? formatRm(form.amount) : 'RM —' }}</div>
              <div class="text-xs text-erp-muted">before tax</div>
            </div>
            <div class="flex justify-between gap-2"><span class="text-erp-muted">Runs</span><span class="text-right font-medium">{{ periodText }}</span></div>
            <div class="flex justify-between gap-2"><span class="text-erp-muted">Orders</span><span class="font-medium">{{ voucher ? voucher.usesText : form.maxUses.trim() ? `up to ${form.maxUses.trim()}` : 'No limit' }}</span></div>
            <div class="flex justify-between gap-2"><span class="text-erp-muted">Applies to</span><span class="text-right font-medium">{{ appliesText }}</span></div>
          </div>
        </SideCard>
        <SideCard title="How it works">
          <p class="m-0 text-[13px] text-erp-subtle">Salespeople see the ones an order cannot take greyed out, with why. Vouchers and cash rebates can go on the same order.</p>
          <p class="m-0 text-[13px] text-erp-subtle">Once an order uses it, its {{ isRebate ? 'code' : 'number' }} and amount stay. End it and add a new one for the next month.</p>
        </SideCard>
        <ActivityList v-if="voucher?.activity?.length" :items="voucher.activity" />
      </div>
    </div>
  </template>
</template>

<style scoped>
.erp-input:disabled {
  color: var(--erp-subtle);
  background: var(--erp-head-bg);
  border-color: var(--erp-border);
  opacity: 1;
}
.pkc {
  border: 1px solid var(--erp-border);
  border-radius: 10px;
  overflow: hidden;
}
.pkc-error {
  border-color: var(--chip-cancelled-text);
}
.pkc-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 10px;
  border: 1px solid var(--erp-border);
  border-radius: 999px;
  background: transparent;
  font-size: 12px;
  font-weight: 500;
  color: var(--erp-subtle);
  cursor: pointer;
}
.pkc-chip span {
  font-size: 11px;
  color: var(--erp-muted);
}
.pkc-chip.on {
  border-color: var(--mod-light-border);
  background: var(--mod-light);
  color: var(--mod-primary);
  font-weight: 600;
}
.pkc-chip.on span {
  color: var(--mod-primary);
}
.pkc-head,
.pkc-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 160px 110px 110px;
  gap: 12px;
  align-items: center;
  padding: 8px 12px;
}
.pkc-head {
  background: var(--erp-head-bg);
  border-bottom: 1px solid var(--erp-border);
  font-size: 12px;
  font-weight: 600;
  color: var(--erp-muted);
}
.pkc-row {
  border-bottom: 1px solid var(--erp-border);
  font-size: 13px;
  cursor: pointer;
}
.pkc-row:last-child {
  border-bottom: 0;
}
.pkc-row:hover {
  background: var(--erp-head-bg);
}
.pkc-row.picked {
  background: var(--mod-light);
}
</style>
