<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import DatePicker from 'primevue/datepicker'
import { useConfirm } from 'primevue/useconfirm'
import { useToast } from 'primevue/usetoast'
import { Lock, Plus, X } from '@lucide/vue'
import { ApiError } from '@/api/http'
import ActivityList from '@/components/erp/ActivityList.vue'
import FormField from '@/components/erp/FormField.vue'
import MasterDataPicker from '@/components/erp/MasterDataPicker.vue'
import PageHeader from '@/components/erp/PageHeader.vue'
import SideCard from '@/components/erp/SideCard.vue'
import StatusChip from '@/components/erp/StatusChip.vue'
import { usePageCrumb } from '@/composables/usePageCrumb'
import { useSession } from '@/composables/useSession'
import { formatDate, formatQty } from '@/utils/format'
import { coreGiftEventsApi, coreLookupsApi, corePackagesApi } from '../api/core'
import type { GiftEventAction, GiftEventDetail, GiftEventInput, SellableItemOption } from '../types'
import { PACKAGE_STATUS_GROUP } from './packages'

/** C25 · Gift Event: the gifts it gives, the packages it is for and its dates (7 Dec 2026). */
const route = useRoute()
const router = useRouter()
const toast = useToast()
const confirm = useConfirm()
const setCrumb = usePageCrumb()
const session = useSession()

const id = computed(() => String(route.params.id))
const isNew = computed(() => id.value === 'new')
const event = ref<GiftEventDetail | null>(null)
const loading = ref(true)
const saving = ref(false)
const errors = ref<Record<string, string>>({})

interface Line {
  key: number
  item: SellableItemOption | null
  qty: string
  uomCode: string
}
type PackagePick = { code: string; name: string }
let nextKey = 1
const form = reactive({
  code: '',
  name: '',
  runsFrom: '',
  runsUntil: '',
  allPackages: true,
  packages: [] as PackagePick[],
  gifts: [] as Line[],
})

const pad = (n: number) => String(n).padStart(2, '0')
const isoToDate = (iso: string) => (iso ? new Date(`${iso}T00:00:00`) : null)
const dateToIso = (value: unknown) => (value instanceof Date ? `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}` : '')
const lineOut = (l: Line) => ({ itemCode: l.item?.code ?? '', qty: l.qty.trim(), uomCode: l.uomCode })
const snapshot = () => JSON.stringify({ ...form, packages: form.packages.map((p) => p.code), gifts: form.gifts.map(lineOut) })
const saved = ref('')
const dirty = computed(() => snapshot() !== saved.value)
const can = (a: GiftEventAction) => Boolean(event.value?.allowedActions.includes(a))
const editable = computed(() => (isNew.value ? session.can('core.price_list.edit') : can('edit')))

function fill(e: GiftEventDetail | null) {
  Object.assign(form, e
    ? {
        code: e.code, name: e.name, runsFrom: e.runsFrom, runsUntil: e.runsUntil ?? '', allPackages: e.allPackages,
        packages: e.packages.map((p) => ({ code: p.code, name: p.name })),
        gifts: e.gifts.map((g) => ({ key: nextKey++, item: { code: g.itemCode, name: g.itemName, baseUom: g.uomCode, units: [g.uomCode] } as SellableItemOption, qty: formatQty(g.qty), uomCode: g.uomCode })),
      }
    : { code: '', name: '', runsFrom: session.today.value, runsUntil: '', allPackages: true, packages: [], gifts: [] })
  saved.value = snapshot()
  errors.value = {}
}
function show(e: GiftEventDetail) {
  event.value = e
  fill(e)
  setCrumb(e.code)
}

onMounted(async () => {
  try {
    const detail = isNew.value ? null : await coreGiftEventsApi.get(id.value)
    event.value = detail
    fill(detail)
    setCrumb(detail?.code ?? 'New gift event')
  } finally {
    loading.value = false
  }
})

const searchGifts = async (q: string) => (await coreLookupsApi.activeItems(q)).items
const searchPackages = async (q: string) => (await corePackagesApi.list({ q, page: 1, pageSize: 20 })).items.map((p) => ({ code: p.code, name: p.name }))
const addGift = () => form.gifts.push({ key: nextKey++, item: null, qty: '1', uomCode: '' })
function pickGift(l: Line, item: SellableItemOption | null) {
  l.item = item
  l.uomCode = item?.units[0] ?? ''
}
function addPackage(p: PackagePick | null) {
  if (p && !form.packages.some((x) => x.code === p.code)) form.packages.push(p)
}
const lineError = (i: number) => errors.value[`gifts[${i}].itemCode`] ?? errors.value[`gifts[${i}].uomCode`] ?? errors.value[`gifts[${i}].qty`]

function body(): GiftEventInput {
  return {
    name: form.name.trim(),
    runsFrom: form.runsFrom,
    runsUntil: form.runsUntil || null,
    allPackages: form.allPackages,
    packageCodes: form.allPackages ? [] : form.packages.map((p) => p.code),
    gifts: form.gifts.map(lineOut),
  }
}

async function save() {
  saving.value = true
  errors.value = {}
  try {
    const result = isNew.value
      ? await coreGiftEventsApi.create({ code: form.code.trim().toUpperCase(), ...body() })
      : await coreGiftEventsApi.update(id.value, { ...body(), version: event.value!.version })
    toast.add({ severity: 'success', summary: isNew.value ? `Gift event ${result.code} created` : 'Gift event saved', life: 3000 })
    if (isNew.value) await router.replace(`/core/gift-events/${result.id}`)
    show(result)
  } catch (error) {
    if (error instanceof ApiError) errors.value = error.fieldErrors
  } finally {
    saving.value = false
  }
}

function endNow() {
  const e = event.value!
  confirm.require({
    header: `End ${e.code} now?`,
    message: 'Today is its last day. Orders dated from tomorrow get no event gift; orders that have it keep it.',
    acceptLabel: 'End now',
    rejectLabel: 'Keep it running',
    accept: async () => {
      show(await coreGiftEventsApi.end(e.id, e.version))
      toast.add({ severity: 'success', summary: `${e.code} ends today`, life: 3000 })
    },
  })
}

function remove() {
  const e = event.value!
  confirm.require({
    header: `Delete ${e.code}?`,
    message: `It has not started, so no order has its gift. The code ${e.code} is not used again.`,
    acceptLabel: 'Delete',
    rejectLabel: 'Keep it',
    acceptClass: 'p-button-danger',
    accept: async () => {
      await coreGiftEventsApi.remove(e.id, e.version)
      toast.add({ severity: 'success', summary: `${e.code} deleted`, life: 3000 })
      void router.push('/core/gift-events')
    },
  })
}
</script>

<template>
  <div v-if="loading" class="erp-card px-6 py-10 text-center text-[13px] text-erp-muted">Loading…</div>

  <template v-else>
    <section class="erp-card px-6 py-[18px]">
      <PageHeader :title="isNew ? 'New gift event' : `Gift event ${event?.code ?? ''}`" subtitle="Extra gifts, on top of the package's own gift, on orders dated inside the event. The code cannot change after saving." document>
        <template #chip>
          <StatusChip v-if="event" :status="event.status" :label="event.statusLabel" :group="PACKAGE_STATUS_GROUP[event.status]" />
        </template>
        <template #actions>
          <template v-if="isNew">
            <RouterLink to="/core/gift-events" class="erp-btn erp-btn-secondary">Cancel</RouterLink>
            <button type="button" class="erp-btn erp-btn-primary" :disabled="saving" @click="save">Save gift event</button>
          </template>
          <template v-else-if="event">
            <button v-if="can('delete')" type="button" class="erp-btn erp-btn-delete" :disabled="saving || dirty" @click="remove">Delete</button>
            <button v-if="can('end')" type="button" class="erp-btn erp-btn-secondary" :disabled="saving || dirty" @click="endNow">End now</button>
            <button v-if="editable" type="button" class="erp-btn erp-btn-primary" :disabled="saving || !dirty" @click="save">Save gift event</button>
            <RouterLink v-else to="/core/gift-events" class="erp-btn erp-btn-secondary">Back</RouterLink>
          </template>
        </template>
      </PageHeader>
    </section>

    <div class="grid grow items-start gap-4 grid-cols-[minmax(0,1fr)_320px]">
      <div class="flex min-w-0 flex-col gap-4">
        <section class="erp-card flex flex-col gap-3.5 px-[18px] py-4">
          <h2 class="m-0 text-[15px] font-bold">General</h2>
          <div class="grid grid-cols-4 gap-x-[18px] gap-y-3.5">
            <FormField v-if="isNew" label="Code" for="code" :error="errors.code">
              <input id="code" v-model="form.code" class="erp-input uppercase placeholder:normal-case" maxlength="40" placeholder="EV-500L-DEC26" />
            </FormField>
            <div v-else class="flex min-w-0 flex-col gap-1.5 text-xs font-medium text-erp-muted">
              <span class="flex justify-between gap-2">
                <label for="code">Code</label>
                <span class="inline-flex items-center gap-1.5"><Lock :size="12" aria-hidden="true" />Never changes</span>
              </span>
              <div id="code" class="erp-input-ro">{{ form.code }}</div>
            </div>
            <FormField label="Name shown on the order" for="name" :error="errors.name" class="col-span-3">
              <input id="name" v-model="form.name" class="erp-input" maxlength="100" placeholder="ADDITIONAL 500L BOTTLE" :disabled="!editable" />
            </FormField>
            <FormField label="Runs from" for="runsFrom" :error="errors.runsFrom">
              <DatePicker v-if="editable" input-id="runsFrom" :model-value="isoToDate(form.runsFrom)" date-format="d M yy" fluid class="erp-date" :invalid="Boolean(errors.runsFrom)" @update:model-value="form.runsFrom = dateToIso($event)" />
              <div v-else class="erp-input-ro">{{ formatDate(form.runsFrom) }}</div>
            </FormField>
            <FormField label="Runs until" for="runsUntil" :error="errors.runsUntil">
              <DatePicker
                v-if="editable"
                input-id="runsUntil"
                :model-value="isoToDate(form.runsUntil)"
                date-format="d M yy"
                placeholder="No end"
                show-button-bar
                fluid
                class="erp-date"
                :invalid="Boolean(errors.runsUntil)"
                @update:model-value="form.runsUntil = dateToIso($event)"
                @clear-click="form.runsUntil = ''"
              />
              <div v-else class="erp-input-ro">{{ form.runsUntil ? formatDate(form.runsUntil) : 'No end' }}</div>
            </FormField>
          </div>
          <p class="m-0 text-xs text-erp-muted">The order's date decides: an order dated inside these days gets the gift, whenever it is released.</p>
        </section>

        <section class="erp-card flex flex-col gap-3.5 px-[18px] py-4">
          <h2 class="m-0 text-[15px] font-bold">Gifts</h2>
          <p v-if="errors.gifts" class="m-0 text-xs font-medium text-note-error-text" role="alert">{{ errors.gifts }}</p>
          <table class="erp-table">
            <thead>
              <tr>
                <th>Gift item</th>
                <th class="w-[110px]">Qty per set</th>
                <th class="w-[112px]">Unit</th>
                <th v-if="editable" class="w-[40px]"><span class="sr-only">Remove</span></th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="!form.gifts.length"><td :colspan="editable ? 4 : 3" class="text-erp-muted">No gifts yet.</td></tr>
              <template v-for="(g, i) in form.gifts" :key="g.key">
                <tr>
                  <td>
                    <MasterDataPicker v-if="editable" :model-value="g.item" :search="searchGifts" placeholder="Type an item code or name" :input-id="`ev-gift-${g.key}`" @update:model-value="pickGift(g, $event)" />
                    <template v-else><span class="font-semibold">{{ g.item?.code }}</span> · {{ g.item?.name }}</template>
                  </td>
                  <td><input v-model="g.qty" class="erp-input text-right" inputmode="decimal" :disabled="!editable" :aria-label="`Quantity of ${g.item?.code ?? 'the gift'}`" /></td>
                  <td>
                    <select v-model="g.uomCode" class="erp-input" :disabled="!editable || !g.item" :aria-label="`Unit of ${g.item?.code ?? 'the gift'}`">
                      <option v-for="u in g.item?.units ?? []" :key="u" :value="u">{{ u }}</option>
                    </select>
                  </td>
                  <td v-if="editable" class="text-right">
                    <button type="button" class="cursor-pointer border-0 bg-transparent p-1 text-erp-muted hover:text-note-error-text" :aria-label="`Remove ${g.item?.code ?? 'the gift'}`" @click="form.gifts.splice(i, 1)"><X :size="15" /></button>
                  </td>
                </tr>
                <tr v-if="lineError(i)">
                  <td :colspan="editable ? 4 : 3" class="pt-0 text-xs font-medium text-note-error-text" role="alert">{{ lineError(i) }}</td>
                </tr>
              </template>
            </tbody>
          </table>
          <div v-if="editable"><button type="button" class="erp-btn erp-btn-secondary" @click="addGift"><Plus :size="14" aria-hidden="true" />Add gift</button></div>
          <p class="m-0 text-xs text-erp-muted">Given per set, at RM 0.00, on top of the package's own gift. The salesperson can take it off an order when the customer does not want it, saying why.</p>
        </section>

        <section class="erp-card flex flex-col gap-3.5 px-[18px] py-4">
          <h2 class="m-0 text-[15px] font-bold">For packages</h2>
          <div class="flex flex-wrap gap-5 text-[13px]" role="radiogroup" aria-label="For packages">
            <label class="inline-flex cursor-pointer items-center gap-2"><input v-model="form.allPackages" type="radio" :value="true" :disabled="!editable" />All packages</label>
            <label class="inline-flex cursor-pointer items-center gap-2"><input v-model="form.allPackages" type="radio" :value="false" :disabled="!editable" />Only these packages</label>
          </div>
          <p v-if="errors.packageCodes" class="m-0 text-xs font-medium text-note-error-text" role="alert">{{ errors.packageCodes }}</p>
          <template v-if="!form.allPackages">
            <div v-if="editable" class="max-w-[420px]">
              <MasterDataPicker :model-value="null" :search="searchPackages" placeholder="Type a package code or name to add it" input-id="ev-package" @update:model-value="addPackage($event)" />
            </div>
            <ul class="m-0 flex list-none flex-col gap-1 p-0 text-[13px]">
              <li v-if="!form.packages.length" class="text-erp-muted">No packages picked yet.</li>
              <li v-for="(p, i) in form.packages" :key="p.code" class="flex items-center gap-2">
                <span class="font-semibold">{{ p.code }}</span> · {{ p.name }}
                <button v-if="editable" type="button" class="cursor-pointer border-0 bg-transparent p-1 text-erp-muted hover:text-note-error-text" :aria-label="`Remove ${p.code}`" @click="form.packages.splice(i, 1)"><X :size="14" /></button>
              </li>
            </ul>
          </template>
        </section>
      </div>

      <div class="flex flex-col gap-4">
        <SideCard title="How it works">
          <p class="m-0 text-[13px] text-erp-muted">When a salesperson adds one of these packages to an order dated inside the event, its gifts join the order as Free lines and leave with the delivery. Ending the event never changes orders that already have it.</p>
        </SideCard>
        <ActivityList v-if="event?.activity.length" :items="event.activity" />
      </div>
    </div>
  </template>
</template>
