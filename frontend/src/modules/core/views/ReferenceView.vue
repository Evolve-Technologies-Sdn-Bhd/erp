<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import Dialog from 'primevue/dialog'
import { useConfirm } from 'primevue/useconfirm'
import { useToast } from 'primevue/usetoast'
import { Plus } from '@lucide/vue'
import { ApiError } from '@/api/http'
import FormField from '@/components/erp/FormField.vue'
import NoticeBanner from '@/components/erp/NoticeBanner.vue'
import PageHeader from '@/components/erp/PageHeader.vue'
import StatusChip from '@/components/erp/StatusChip.vue'
import StatusTabs from '@/components/erp/StatusTabs.vue'
import SwitchToggle from '@/components/erp/SwitchToggle.vue'
import { coreInventoryMenu } from '../inventoryMenu'
import { coreReferenceApi } from '../api/core'
import type { ItemGroupDefaults, ItemType, ReferenceData, ReferenceEntry, ReferenceListKey, TechnicianGroupKind } from '../types'
import { ITEM_TYPE_OPTIONS } from './items'

/** C12 · Reference lists: item groups, customer categories, areas, credit terms, package categories, salesman groups (CoreReference.html) */
const route = useRoute()
const router = useRouter()
const toast = useToast()
const confirm = useConfirm()

const ALL_LISTS: { key: ReferenceListKey; label: string; one: string }[] = [
  { key: 'item-groups', label: 'Item groups', one: 'item group' },
  { key: 'customer-categories', label: 'Customer categories', one: 'customer category' },
  { key: 'areas', label: 'Areas', one: 'area' },
  { key: 'credit-terms', label: 'Credit terms', one: 'credit term' },
  { key: 'package-categories', label: 'Package categories', one: 'package category' },
  { key: 'salesman-groups', label: 'Salesman groups', one: 'salesman group' },
  { key: 'technician-groups', label: 'Technician groups', one: 'technician group' },
]

/**
 * Core's Inventory menu (CORE_INVENTORY_MENU=on) opens this page as Item Groups, with the two lists items and packages
 * pick from; Reference Lists then keeps the others. With the standard menu, Reference Lists shows them all.
 */
const ITEM_LISTS: ReferenceListKey[] = ['item-groups', 'package-categories']
const inInventory = computed(() => route.name === 'core-item-groups')
const LISTS_REF = computed(() =>
  inInventory.value ? ALL_LISTS.filter((l) => ITEM_LISTS.includes(l.key)) : coreInventoryMenu() ? ALL_LISTS.filter((l) => !ITEM_LISTS.includes(l.key)) : ALL_LISTS,
)

const data = ref<ReferenceData | null>(null)
onMounted(async () => {
  data.value = await coreReferenceApi.list()
})

/** The tab lives in the URL (?list=areas) so back and refresh keep it. */
const first = computed(() => LISTS_REF.value[0]!.key)
const active = computed<ReferenceListKey>(() => (LISTS_REF.value.some((l) => l.key === route.query.list) ? (route.query.list as ReferenceListKey) : first.value))
const current = computed(() => LISTS_REF.value.find((l) => l.key === active.value)!)
const rows = computed(() => data.value?.lists[active.value] ?? [])
const counts = computed(() => (data.value ? Object.fromEntries(LISTS_REF.value.map((l) => [l.key, data.value!.lists[l.key].length])) : null))
const isTerms = computed(() => active.value === 'credit-terms')
const isAreas = computed(() => active.value === 'areas')
/** Technician groups (7 Dec 2026): the name is the group's code; the description is printed on the sales order. */
const isTechnicians = computed(() => active.value === 'technician-groups')
const isGroups = computed(() => active.value === 'item-groups')
/** Package categories (28 Dec 2026): their order is the order of the tabs when picking a package. */
const isPackageCats = computed(() => active.value === 'package-categories')
const select = (key: string) => router.replace({ query: { ...route.query, list: key === first.value ? undefined : key } })
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

// ── Add / edit dialog ────────────────────────────────────────────────────────
const open = ref(false)
const editing = ref<ReferenceEntry | null>(null)
const form = reactive({ name: '', days: '' as number | '', code: '', description: '', kind: 'INSTALLATION' as TechnicianGroupKind, sortOrder: '' as number | '', isActive: true })
/** What a technician group is for (28 Dec 2026): the sales order's option it is picked for. */
const KINDS: { value: TechnicianGroupKind; label: string }[] = [{ value: 'INSTALLATION', label: 'Installation' }, { value: 'DELIVERY', label: 'Delivery' }, { value: 'COLLECT', label: 'Cash and Carry' }]
/** Item groups (7 Dec 2026): what a new item of the group starts with; '' is no default. */
type YesNo = '' | 'yes' | 'no'
const defaults = reactive({ type: '' as ItemType | '', canBuy: '' as YesNo, purchaseTax: '', canSell: '' as YesNo, salesTax: '', hasTag: '' as YesNo })
const yn = (v: boolean | null | undefined): YesNo => (v === true ? 'yes' : v === false ? 'no' : '')
const bool = (v: YesNo) => (v === 'yes' ? true : v === 'no' ? false : null)
function defaultsInput(): Partial<ItemGroupDefaults> {
  if (!isGroups.value) return {}
  return {
    defaultType: defaults.type || null,
    defaultCanBuy: bool(defaults.canBuy),
    defaultPurchaseTax: defaults.purchaseTax || null,
    defaultCanSell: bool(defaults.canSell),
    defaultSalesTax: defaults.salesTax || null,
    defaultHasTag: bool(defaults.hasTag),
  }
}
const errors = ref<Record<string, string>>({})
const saving = ref(false)

function edit(entry: ReferenceEntry | null) {
  errors.value = {}
  editing.value = entry
  Object.assign(form, { name: entry?.name ?? '', days: entry?.days ?? '', code: entry?.code ?? '', description: entry?.description ?? '', kind: entry?.kind ?? 'INSTALLATION', sortOrder: entry?.sortOrder ?? '', isActive: entry?.isActive ?? true })
  const d = entry?.defaults
  Object.assign(defaults, {
    type: d?.defaultType ?? '', canBuy: yn(d?.defaultCanBuy), purchaseTax: d?.defaultPurchaseTax ?? '',
    canSell: yn(d?.defaultCanSell), salesTax: d?.defaultSalesTax ?? '', hasTag: yn(d?.defaultHasTag),
  })
  open.value = true
}

async function save() {
  saving.value = true
  errors.value = {}
  const list = active.value
  const days = isTerms.value && form.days !== '' ? Number(form.days) : undefined
  const code = isAreas.value ? form.code.trim().toUpperCase() || null : undefined
  const description = isTechnicians.value ? form.description.trim() || null : undefined
  const kind = isTechnicians.value ? form.kind : undefined
  const sortOrder = isPackageCats.value ? (form.sortOrder === '' ? 0 : Number(form.sortOrder)) : undefined
  const name = isTechnicians.value ? form.name.trim().toUpperCase() : form.name.trim()
  try {
    data.value = editing.value
      ? await coreReferenceApi.update(list, editing.value.id, { name, days, code, description, kind, sortOrder, ...defaultsInput(), isActive: form.isActive, version: editing.value.version })
      : await coreReferenceApi.create(list, { name, days, code, description, kind, sortOrder, ...defaultsInput() })
    toast.add({ severity: 'success', summary: editing.value ? `${cap(current.value.one)} saved` : `${cap(current.value.one)} “${form.name.trim()}” added`, life: 3000 })
    open.value = false
  } catch (error) {
    if (error instanceof ApiError) errors.value = error.fieldErrors
  } finally {
    saving.value = false
  }
}

function remove() {
  const e = editing.value!
  const list = active.value
  confirm.require({
    header: `Delete “${e.name}”?`,
    message: 'Nothing uses it, so it can go.',
    acceptLabel: 'Delete',
    rejectLabel: 'Keep it',
    acceptClass: 'p-button-danger',
    accept: async () => {
      data.value = await coreReferenceApi.remove(list, e.id, e.version)
      toast.add({ severity: 'success', summary: `“${e.name}” deleted`, life: 3000 })
      open.value = false
    },
  })
}
</script>

<template>
  <div v-if="!data" class="erp-card px-6 py-10 text-center text-[13px] text-erp-muted">Loading…</div>

  <section v-else class="erp-card flex flex-col gap-3 px-6 py-[18px]">
    <PageHeader
      :title="inInventory ? 'Item groups' : 'Reference lists'"
      :subtitle="inInventory ? 'The groups items are sorted into, and the categories packages are shown under. Items and packages pick from these lists.' : 'The short lists that items and customers pick from. Today these are typed; once here, they are picked from a list.'"
    >
      <template v-if="data.canEdit" #actions>
        <button type="button" class="erp-btn erp-btn-add" @click="edit(null)"><Plus :size="14" :stroke-width="2.5" aria-hidden="true" />Add {{ current.one }}</button>
      </template>
    </PageHeader>
    <StatusTabs :tabs="LISTS_REF" :counts="counts" :active="active" @select="select" />
    <NoticeBanner v-if="active === 'item-groups' && data.lookAlike" kind="warning">{{ data.lookAlike }}</NoticeBanner>

    <table data-tour="ref:list" class="erp-table">
      <thead>
        <tr>
          <th>Name</th>
          <th v-if="isTerms">Days</th>
          <th v-if="isAreas">Short code</th>
          <th v-if="isGroups">New items start as</th>
          <th v-if="isPackageCats">Order</th>
          <th v-if="isTechnicians">For</th>
          <th v-if="isTechnicians">Printed on the sales order</th>
          <th>Used by</th>
          <th>Status</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="e in rows" :key="e.id">
          <td>
            <button v-if="data.canEdit" type="button" class="cursor-pointer border-0 bg-transparent p-0 text-left font-semibold text-erp-text hover:text-mod-accent" @click="edit(e)">{{ e.name }}</button>
            <span v-else class="font-semibold">{{ e.name }}</span>
          </td>
          <td v-if="isTerms">{{ e.days }}</td>
          <td v-if="isAreas"><span v-if="e.code" class="font-mono">{{ e.code }}</span><span v-else class="text-note-error-text">Missing</span></td>
          <td v-if="isGroups" class="text-erp-muted">{{ e.defaultsText || '—' }}</td>
          <td v-if="isPackageCats">{{ e.sortOrder ?? 0 }}</td>
          <td v-if="isTechnicians">{{ e.kindLabel ?? 'Installation' }}</td>
          <td v-if="isTechnicians" class="text-erp-muted">{{ e.description || '—' }}</td>
          <td>{{ e.usedBy }}</td>
          <td><StatusChip :status="e.isActive ? 'ACTIVE' : 'INACTIVE'" :label="e.isActive ? 'Active' : 'Inactive'" :group="e.isActive ? 'done' : 'draft'" /></td>
        </tr>
        <tr v-if="!rows.length"><td :colspan="isTechnicians ? 5 : isTerms || isAreas || isGroups || isPackageCats ? 4 : 3" class="text-erp-muted">Nothing on this list yet.</td></tr>
      </tbody>
    </table>
    <span class="text-xs text-erp-muted">An entry in use cannot be deleted; make it inactive instead, and new records can no longer pick it.</span>
  </section>

  <Dialog v-model:visible="open" data-tour="ref:dialog" modal :header="editing ? `${cap(current.one)} “${editing.name}”` : `Add ${current.one}`" :style="{ width: isGroups ? '520px' : '440px' }">
    <div class="flex flex-col gap-3.5">
      <FormField label="Name" for="ref-name" :error="errors.name">
        <input id="ref-name" v-model="form.name" class="erp-input" maxlength="50" :disabled="Boolean(editing?.refusals.rename)" :placeholder="isTerms ? '60 days' : ''" />
      </FormField>
      <span v-if="editing?.refusals.rename" class="-mt-2 text-xs text-erp-muted">{{ editing.refusals.rename }}</span>
      <template v-if="isTerms">
        <FormField label="Days to pay" for="ref-days" :error="errors.days">
          <input id="ref-days" v-model.number="form.days" class="erp-input" type="number" min="0" max="365" :disabled="Boolean(editing?.refusals.days)" placeholder="60" />
        </FormField>
        <span v-if="editing?.refusals.days" class="-mt-2 text-xs text-erp-muted">{{ editing.refusals.days }}</span>
      </template>
      <template v-if="isPackageCats">
        <FormField label="Order" for="ref-order" :error="errors.sortOrder">
          <input id="ref-order" v-model.number="form.sortOrder" class="erp-input" type="number" min="0" max="999" placeholder="1" />
        </FormField>
        <span class="-mt-2 text-xs text-erp-muted">The tabs when picking a package, on the phone and on the sales order, go from the lowest number up; equal numbers go by name.</span>
      </template>
      <template v-if="isTechnicians">
        <FormField label="For" for="ref-kind" :error="errors.kind">
          <select id="ref-kind" v-model="form.kind" class="erp-input">
            <option v-for="k in KINDS" :key="k.value" :value="k.value">{{ k.label }}</option>
          </select>
        </FormField>
        <span class="-mt-2 text-xs text-erp-muted">A sales order with a package lists only the groups for its option: Installation, Delivery only, or Collect (Cash and Carry).</span>
        <FormField label="Printed on the sales order" for="ref-description" :error="errors.description">
          <textarea id="ref-description" v-model="form.description" class="erp-input h-auto py-2" rows="3" maxlength="200" placeholder="DELIVERY & INSTALLATION INDOOR 3M TUBING & OUTDOOR 3 WAY VALVE + POLY PIPE (10 FEET)" />
        </FormField>
        <span class="-mt-2 text-xs text-erp-muted">The name is the group's code, like SUB-INSTALL-COMBO; it never changes once saved. Put each installer in a group in Scheduling › Slots and Stages.</span>
      </template>
      <template v-if="isAreas">
        <FormField label="Short code" for="ref-code" :error="errors.code">
          <input id="ref-code" v-model="form.code" class="erp-input uppercase" maxlength="6" placeholder="KL" />
        </FormField>
        <span class="-mt-2 text-xs text-erp-muted">Document numbers carry it, like QUO-KL2026110001. Numbers already given never change.</span>
      </template>
      <template v-if="isGroups">
        <div class="mt-1 border-t border-erp-border pt-3 text-[13px] font-semibold">New items start as</div>
        <span class="-mt-2 text-xs text-erp-muted">Filled in when a new item picks this group, on the item form and in an import. Items already saved do not change. Every item needs at least one tax code, even one that is neither bought nor sold.</span>
        <div class="grid grid-cols-2 gap-3">
          <FormField label="Type" for="def-type">
            <select id="def-type" v-model="defaults.type" class="erp-input">
              <option value="">No default</option>
              <option v-for="t in ITEM_TYPE_OPTIONS" :key="t.value" :value="t.value">{{ t.label }}</option>
            </select>
          </FormField>
          <FormField label="RFID tag" for="def-tag">
            <select id="def-tag" v-model="defaults.hasTag" class="erp-input">
              <option value="">No default</option>
              <option value="yes">Has a tag</option>
              <option value="no">No tag</option>
            </select>
          </FormField>
          <FormField label="Can be sold" for="def-sell">
            <select id="def-sell" v-model="defaults.canSell" class="erp-input">
              <option value="">No default</option>
              <option value="yes">Yes</option>
              <option value="no">No</option>
            </select>
          </FormField>
          <FormField label="Sales tax" for="def-stax" :error="errors.defaultSalesTax">
            <select id="def-stax" v-model="defaults.salesTax" class="erp-input">
              <option value="">No default</option>
              <option v-for="t in data?.taxCodes ?? []" :key="t" :value="t">{{ t }}</option>
            </select>
          </FormField>
          <FormField label="Can be bought" for="def-buy">
            <select id="def-buy" v-model="defaults.canBuy" class="erp-input">
              <option value="">No default</option>
              <option value="yes">Yes</option>
              <option value="no">No</option>
            </select>
          </FormField>
          <FormField label="Purchase tax" for="def-ptax" :error="errors.defaultPurchaseTax">
            <select id="def-ptax" v-model="defaults.purchaseTax" class="erp-input">
              <option value="">No default</option>
              <option v-for="t in data?.taxCodes ?? []" :key="t" :value="t">{{ t }}</option>
            </select>
          </FormField>
        </div>
      </template>
      <template v-if="editing">
        <span class="inline-flex items-center gap-2 text-[13px] font-medium"><SwitchToggle v-model="form.isActive" label="Active" />{{ form.isActive ? 'Active' : 'Inactive: new records can no longer pick it' }}</span>
        <p class="m-0 text-[13px] text-erp-muted">Used by: {{ editing.usedBy }}.</p>
      </template>
    </div>
    <template #footer>
      <button v-if="editing && !editing.refusals.delete" type="button" class="erp-btn erp-btn-delete mr-auto" :disabled="saving" @click="remove">Delete</button>
      <button type="button" class="erp-btn erp-btn-secondary" @click="open = false">Cancel</button>
      <button type="button" class="erp-btn erp-btn-primary" :disabled="saving" @click="save">{{ editing ? 'Save' : `Add ${current.one}` }}</button>
    </template>
  </Dialog>
</template>

<style scoped>
.erp-input:disabled {
  color: var(--erp-subtle);
  background: var(--erp-head-bg);
  border-color: var(--erp-border);
  opacity: 1;
}
</style>
