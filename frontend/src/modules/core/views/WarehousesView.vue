<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import Column from 'primevue/column'
import DataList from '@/components/erp/DataList.vue'
import ListBox from '@/components/erp/ListBox.vue'
import Pager from '@/components/erp/Pager.vue'
import { useLocalList } from '@/composables/useLocalList'
import { useRoute, useRouter } from 'vue-router'
import Dialog from 'primevue/dialog'
import Drawer from 'primevue/drawer'
import { useConfirm } from 'primevue/useconfirm'
import { useToast } from 'primevue/usetoast'
import { Info, Lock, Pencil, Plus, X } from '@lucide/vue'
import { ApiError } from '@/api/http'
import FormField from '@/components/erp/FormField.vue'
import NoticeBanner from '@/components/erp/NoticeBanner.vue'
import PageHeader from '@/components/erp/PageHeader.vue'
import StatusChip from '@/components/erp/StatusChip.vue'
import SwitchToggle from '@/components/erp/SwitchToggle.vue'
import { coreWarehousesApi } from '../api/core'
import type { WarehouseDetail, WarehouseRow, WarehousesData } from '../types'

/**
 * C13 · Warehouses, with their locations read only (CoreWarehouses.html). Since 8 Dec 2026 the list takes the full
 * width like every other list, and a warehouse opens in a drawer: its details, Edit, and its locations.
 */
const route = useRoute()
const router = useRouter()
const toast = useToast()
const confirm = useConfirm()

const data = ref<WarehousesData | null>(null)
// In the shared list box (2 Dec 2026): searched and paged here, the list is loaded whole.
const warehouseRows = computed(() => data.value?.warehouses ?? [])
const warehouses = useLocalList(warehouseRows, (w) => `${w.code} ${w.name} ${w.branch}`)
const warehouseCount = warehouses.count('warehouse')
onMounted(async () => {
  data.value = await coreWarehousesApi.list()
})

/** The warehouse open in the drawer (?w=HQ-MAIN, so back and refresh keep it); none until one is clicked. */
const selected = computed<WarehouseRow | null>(() => (data.value?.warehouses ?? []).find((w) => w.code === route.query.w) ?? null)
const select = (w: WarehouseRow) => router.replace({ query: { ...route.query, w: w.code } })
const drawerOpen = computed({
  get: () => Boolean(selected.value),
  set: (v: boolean) => {
    if (!v) void router.replace({ query: { ...route.query, w: undefined } })
  },
})
/** "CHM · Intact Water …" → "CHM": the name is the warehouse's own column already. */
const branchCode = (w: WarehouseRow) => w.branchCode || w.branch.split(' · ')[0]

// ── Add / edit dialog ────────────────────────────────────────────────────────
const open = ref(false)
const editing = ref<WarehouseDetail | null>(null)
const form = reactive({ code: '', name: '', branchCode: '', isActive: true })
const errors = ref<Record<string, string>>({})
const saving = ref(false)

async function edit(w: WarehouseRow | null) {
  errors.value = {}
  editing.value = w ? await coreWarehousesApi.get(w.id) : null
  Object.assign(form, { code: w?.code ?? '', name: w?.name ?? '', branchCode: w?.branchCode ?? data.value?.branches[0]?.code ?? '', isActive: w?.isActive ?? true })
  open.value = true
}

const usageLine = computed(() => {
  const d = editing.value
  if (!d) return ''
  const docs = d.usage.documents
  const where = d.usage.modules.filter((m) => m.documents > 0).map((m) => (m.module === 'purchase' ? 'Purchase' : m.module === 'sales' ? 'Sales' : m.module))
  return docs ? `Used on ${docs} document${docs === 1 ? '' : 's'} in ${where.join(' and ')}.` : 'Not used on any document yet.'
})

async function save() {
  saving.value = true
  errors.value = {}
  try {
    const name = form.name.trim()
    data.value = editing.value
      ? await coreWarehousesApi.update(editing.value.id, { name, branchCode: form.branchCode, isActive: form.isActive, version: editing.value.version })
      : await coreWarehousesApi.create({ code: form.code.trim().toUpperCase(), name, branchCode: form.branchCode })
    const code = editing.value?.code ?? form.code.trim().toUpperCase()
    toast.add({ severity: 'success', summary: editing.value ? `Warehouse ${code} saved` : `Warehouse ${code} added`, life: 3000 })
    if (!editing.value) void router.replace({ query: { ...route.query, w: code } })
    open.value = false
  } catch (error) {
    if (error instanceof ApiError) errors.value = error.fieldErrors
  } finally {
    saving.value = false
  }
}

function remove() {
  const d = editing.value!
  confirm.require({
    header: `Delete warehouse ${d.code}?`,
    message: `No document uses ${d.code} and it has no locations, so it can go. The code is not used again.`,
    acceptLabel: 'Delete',
    rejectLabel: 'Keep it',
    acceptClass: 'p-button-danger',
    accept: async () => {
      data.value = await coreWarehousesApi.remove(d.id, d.version)
      toast.add({ severity: 'success', summary: `Warehouse ${d.code} deleted`, life: 3000 })
      open.value = false
      void router.replace({ query: { ...route.query, w: undefined } })
    },
  })
}
</script>

<template>
  <div v-if="!data" class="erp-card px-6 py-10 text-center text-[13px] text-erp-muted">Loading…</div>

  <section v-else class="flex min-w-0 flex-col gap-3.5">
    <PageHeader title="Warehouses" subtitle="Where goods are received, stored and delivered from. Click a warehouse to see its details and locations.">
      <template v-if="data.canEdit" #actions>
        <button type="button" class="erp-btn erp-btn-add" @click="edit(null)"><Plus :size="14" :stroke-width="2.5" aria-hidden="true" />Add warehouse</button>
      </template>
    </PageHeader>
    <ListBox v-model:search="warehouses.search.value" placeholder="Search warehouse" :count="warehouseCount">
      <div data-tour="core:warehouses">
        <DataList :rows="warehouses.shown.value" empty-text="No warehouse matches.">
          <Column header="Code">
            <template #body="{ data: w }">
              <button type="button" class="erp-link cursor-pointer border-0 bg-transparent p-0 text-left font-semibold whitespace-nowrap text-erp-link" @click="select(w)">{{ w.code }}</button>
            </template>
          </Column>
          <Column header="Name" field="name" />
          <Column header="Branch">
            <template #body="{ data: w }"><span class="whitespace-nowrap" :title="w.branch">{{ branchCode(w) }}</span></template>
          </Column>
          <Column header="Locations">
            <template #body="{ data: w }">
              <button v-if="w.locations.length" type="button" class="erp-link cursor-pointer border-0 bg-transparent p-0 whitespace-nowrap" @click="select(w)">
                {{ w.locations.length }} location{{ w.locations.length === 1 ? '' : 's' }}
              </button>
              <span v-else class="whitespace-nowrap text-erp-muted">No locations</span>
            </template>
          </Column>
          <Column header="Status">
            <template #body="{ data: w }"><StatusChip :status="w.isActive ? 'ACTIVE' : 'INACTIVE'" :label="w.isActive ? 'Active' : 'Inactive'" :group="w.isActive ? 'done' : 'draft'" /></template>
          </Column>
        </DataList>
      </div>
      <template #footer>
        <div class="flex items-center justify-between">
          <span class="text-xs text-erp-muted">{{ warehouseCount }}</span>
          <Pager v-if="warehouses.matches.value.length > warehouses.pageSize" :page="warehouses.page.value" :page-size="warehouses.pageSize" :total="warehouses.matches.value.length" @change="(n: number) => (warehouses.page.value = n)" />
        </div>
      </template>
    </ListBox>
  </section>

  <!-- One warehouse: its details, Edit, and its locations (read only, from the WMS). -->
  <Drawer v-model:visible="drawerOpen" position="right" :show-close-icon="false" class="wh-drawer" :style="{ width: '560px', maxWidth: '96vw' }">
    <template #container>
      <div v-if="selected" data-tour="wh:drawer" class="flex h-full flex-col">
        <header class="flex items-start justify-between gap-3 border-b border-erp-border px-6 py-5">
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <h2 class="m-0 text-lg font-bold">{{ selected.code }}</h2>
              <StatusChip :status="selected.isActive ? 'ACTIVE' : 'INACTIVE'" :label="selected.isActive ? 'Active' : 'Inactive'" :group="selected.isActive ? 'done' : 'draft'" />
            </div>
            <p class="m-0 mt-1 text-[13px] text-erp-muted">{{ selected.name }}</p>
          </div>
          <div class="flex shrink-0 items-center gap-2">
            <button v-if="data?.canEdit" type="button" class="erp-btn erp-btn-secondary" @click="edit(selected)"><Pencil :size="14" aria-hidden="true" />Edit</button>
            <button type="button" class="wh-close" aria-label="Close" @click="drawerOpen = false"><X :size="16" aria-hidden="true" /></button>
          </div>
        </header>

        <div class="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-6 py-5">
          <dl class="m-0 grid grid-cols-[110px_1fr] gap-x-4 gap-y-2.5 text-[13px]">
            <dt class="text-erp-muted">Code</dt>
            <dd class="m-0 font-semibold">{{ selected.code }}</dd>
            <dt class="text-erp-muted">Name</dt>
            <dd class="m-0">{{ selected.name }}</dd>
            <dt class="text-erp-muted">Branch</dt>
            <dd class="m-0">{{ selected.branch }}</dd>
            <dt class="text-erp-muted">Locations</dt>
            <dd class="m-0">{{ selected.locations.length }}</dd>
          </dl>

          <section data-tour="core:locations" class="flex flex-col gap-2.5">
            <div class="flex items-center justify-between gap-2">
              <h3 class="m-0 text-[14px] font-bold">Locations</h3>
              <span class="inline-flex items-center gap-1.5 text-xs text-erp-muted"><Lock :size="12" aria-hidden="true" />Read only</span>
            </div>
            <p class="m-0 inline-flex items-start gap-1.5 text-xs text-erp-muted">
              <Info :size="13" aria-hidden="true" class="mt-px shrink-0" />Racks and bins come from the WMS: they are added and changed there.
            </p>
            <table v-if="selected.locations.length" class="erp-table">
              <thead><tr><th>Code</th><th>Name</th><th>Status</th></tr></thead>
              <tbody>
                <tr v-for="l in selected.locations" :key="l.code">
                  <td class="font-semibold whitespace-nowrap">{{ l.code }}</td>
                  <td>{{ l.name }}</td>
                  <td><StatusChip :status="l.isActive ? 'ACTIVE' : 'INACTIVE'" :label="l.isActive ? 'Active' : 'Inactive'" :group="l.isActive ? 'done' : 'draft'" /></td>
                </tr>
              </tbody>
            </table>
            <p v-else class="m-0 rounded-lg border border-dashed border-erp-border px-4 py-6 text-center text-[13px] text-erp-muted">No locations yet. The WMS adds them once it is connected.</p>
          </section>
        </div>
      </div>
    </template>
  </Drawer>

  <Dialog v-model:visible="open" data-tour="wh:dialog" modal :header="editing ? `Warehouse ${editing.code}` : 'Add warehouse'" :style="{ width: '460px' }">
    <div class="flex flex-col gap-3.5">
      <div class="flex min-w-0 flex-col gap-1.5 text-xs font-medium text-erp-muted">
        <span class="flex justify-between gap-2">
          <label for="wh-code">Code</label>
          <span v-if="editing" class="inline-flex items-center gap-1.5"><Lock :size="12" aria-hidden="true" />Never changes</span>
        </span>
        <div v-if="editing" id="wh-code" class="erp-input-ro">{{ form.code }}</div>
        <input v-else id="wh-code" v-model="form.code" class="erp-input uppercase placeholder:normal-case" maxlength="20" placeholder="KL-MAIN" />
        <span v-if="errors.code" class="text-xs font-medium text-note-error-text" role="alert">{{ errors.code }}</span>
      </div>
      <FormField label="Name" for="wh-name" :error="errors.name">
        <input id="wh-name" v-model="form.name" class="erp-input" maxlength="100" placeholder="Kuala Lumpur · main" />
      </FormField>
      <FormField label="Branch" for="wh-branch" :error="errors.branchCode">
        <select id="wh-branch" v-model="form.branchCode" class="erp-input" :disabled="Boolean(editing?.refusals.branch)">
          <option v-for="b in data?.branches ?? []" :key="b.code" :value="b.code">{{ b.code }} · {{ b.name }}</option>
        </select>
      </FormField>
      <span v-if="editing?.refusals.branch" class="-mt-2 text-xs text-erp-muted">{{ editing.refusals.branch }}</span>
      <template v-if="editing">
        <span class="inline-flex items-center gap-2 text-[13px] font-medium">
          <SwitchToggle v-model="form.isActive" label="Active" :disabled="Boolean(editing.refusals.deactivate) && editing.isActive" />{{ form.isActive ? 'Active' : 'Inactive' }}
        </span>
        <p class="m-0 text-[13px] text-erp-muted">{{ usageLine }}</p>
        <NoticeBanner v-if="editing.refusals.deactivate && editing.isActive" kind="info">{{ editing.refusals.deactivate }}</NoticeBanner>
        <p v-if="editing.refusals.delete" class="m-0 text-xs text-erp-muted">{{ editing.refusals.delete }}</p>
      </template>
      <span v-else class="text-xs text-erp-muted">A new warehouse has no locations: the WMS adds them once it is connected.</span>
    </div>
    <template #footer>
      <button v-if="editing?.allowedActions.includes('delete')" type="button" class="erp-btn erp-btn-delete mr-auto" :disabled="saving" @click="remove">Delete</button>
      <button type="button" class="erp-btn erp-btn-secondary" @click="open = false">Cancel</button>
      <button type="button" class="erp-btn erp-btn-primary" :disabled="saving" @click="save">{{ editing ? 'Save' : 'Add warehouse' }}</button>
    </template>
  </Dialog>
</template>

<style scoped>
.wh-close {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  padding: 0;
  color: var(--erp-muted);
  cursor: pointer;
  background: transparent;
  border: 1px solid var(--erp-border);
  border-radius: 999px;
}
.wh-close:hover {
  color: var(--erp-text);
  background: var(--erp-head-bg);
}
.erp-input:disabled {
  color: var(--erp-subtle);
  background: var(--erp-head-bg);
  border-color: var(--erp-border);
  opacity: 1;
}
</style>
