<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import Dialog from 'primevue/dialog'
import { useConfirm } from 'primevue/useconfirm'
import { useToast } from 'primevue/usetoast'
import { Plus } from '@lucide/vue'
import { ApiError } from '@/api/http'
import FormField from '@/components/erp/FormField.vue'
import PageHeader from '@/components/erp/PageHeader.vue'
import StatusChip from '@/components/erp/StatusChip.vue'
import SwitchToggle from '@/components/erp/SwitchToggle.vue'
import { formatDateTime } from '@/utils/format'
import { salesTypesApi } from '../api/sales'
import type { SalesTypeColor, SalesTypeRow, SalesTypesData } from '../types'

/**
 * S39 · Sales Types (1 Dec 2026, a client): the company's own tags for its orders, each with a colour. Once any is
 * active, every order needs one to be released. A type in use is made inactive, never deleted; its code never changes.
 */
const toast = useToast()
const confirm = useConfirm()
const data = ref<SalesTypesData | null>(null)
onMounted(async () => {
  data.value = await salesTypesApi.list()
})

const COLOR_NAMES: Record<SalesTypeColor, string> = {
  blue: 'Blue', green: 'Green', orange: 'Orange', purple: 'Purple', teal: 'Teal', pink: 'Pink', amber: 'Amber', red: 'Red', slate: 'Slate',
}

const open = ref(false)
const editing = ref<SalesTypeRow | null>(null)
const form = reactive({ name: '', code: '', color: 'blue' as SalesTypeColor, isActive: true, asksFair: false })
const errors = ref<Record<string, string>>({})
const saving = ref(false)

function edit(t: SalesTypeRow | null) {
  editing.value = t
  errors.value = {}
  Object.assign(form, { name: t?.name ?? '', code: t?.code ?? '', color: (t?.color as SalesTypeColor) ?? 'blue', isActive: t?.isActive ?? true, asksFair: t?.asksFair ?? false })
  open.value = true
}

async function save() {
  saving.value = true
  errors.value = {}
  try {
    data.value = editing.value
      ? await salesTypesApi.update(editing.value.id, { name: form.name.trim(), color: form.color, isActive: form.isActive, asksFair: form.asksFair, version: editing.value.version })
      : await salesTypesApi.create({ name: form.name.trim(), code: form.code.trim() || undefined, color: form.color, asksFair: form.asksFair })
    toast.add({ severity: 'success', summary: editing.value ? 'Sales type saved' : `Sales type ${form.name.trim()} added`, life: 3000 })
    open.value = false
  } catch (error) {
    if (error instanceof ApiError) errors.value = error.fieldErrors
  } finally {
    saving.value = false
  }
}

function remove() {
  const t = editing.value!
  confirm.require({
    header: `Delete ${t.name}?`,
    message: 'No order uses it, so it can go.',
    acceptLabel: 'Delete',
    rejectLabel: 'Keep it',
    acceptClass: 'p-button-danger',
    accept: async () => {
      data.value = await salesTypesApi.remove(t.id, t.version)
      toast.add({ severity: 'success', summary: `${t.name} deleted`, life: 3000 })
      open.value = false
    },
  })
}
</script>

<template>
  <div v-if="!data" class="erp-card px-6 py-10 text-center text-[13px] text-erp-muted">Loading…</div>

  <template v-else>
    <PageHeader title="Sales Types" subtitle="Your own tags for orders: where or how they were sold. Once you keep any, every order needs one before it is released.">
      <template v-if="data.canEdit" #actions>
        <button type="button" class="erp-btn erp-btn-add" @click="edit(null)"><Plus :size="14" :stroke-width="2.5" aria-hidden="true" />Add sales type</button>
      </template>
    </PageHeader>

    <section class="erp-card flex flex-col gap-3 px-5 py-[18px]">
      <table class="erp-table">
        <thead>
          <tr><th>Sales type</th><th>Code</th><th>Fair</th><th class="num">Orders</th><th>Status</th></tr>
        </thead>
        <tbody>
          <tr v-for="t in data.items" :key="t.id">
            <td>
              <button v-if="data.canEdit" type="button" class="cursor-pointer border-0 bg-transparent p-0" :aria-label="`Change ${t.name}`" @click="edit(t)">
                <span class="erp-type-chip" :data-color="t.color">{{ t.name }}</span>
              </button>
              <span v-else class="erp-type-chip" :data-color="t.color">{{ t.name }}</span>
            </td>
            <td class="font-mono text-xs text-erp-muted">{{ t.code }}</td>
            <td class="text-xs">{{ t.asksFair ? 'Picks the fair' : '' }}</td>
            <td class="num">{{ t.orders }}</td>
            <td><StatusChip :status="t.isActive ? 'ACTIVE' : 'INACTIVE'" :label="t.isActive ? 'Active' : 'Inactive'" :group="t.isActive ? 'done' : 'draft'" /></td>
          </tr>
          <tr v-if="!data.items.length"><td colspan="5" class="text-erp-muted">No sales types yet. Orders are released without one until you add the first.</td></tr>
        </tbody>
      </table>
      <p class="m-0 text-xs text-erp-muted">A type in use cannot be deleted: make it inactive, and new orders can no longer pick it.</p>
    </section>

    <section v-if="data.history.length" class="erp-card flex flex-col gap-2 px-5 py-[18px]">
      <h2 class="m-0 text-[15px] font-bold">Change history</h2>
      <div v-for="(h, n) in data.history" :key="n" class="text-[13px]">
        <span class="text-erp-muted">{{ formatDateTime(h.at) }} · {{ h.by }}</span> · {{ h.message }}
      </div>
    </section>
  </template>

  <Dialog v-model:visible="open" modal :header="editing ? `Sales type ${editing.name}` : 'Add sales type'" :style="{ width: '440px' }">
    <div class="flex flex-col gap-3.5">
      <FormField label="Name" for="st-name" :error="errors.name">
        <input id="st-name" v-model="form.name" class="erp-input" maxlength="60" placeholder="Bulk Purchase" />
      </FormField>
      <FormField label="Code" for="st-code" :error="errors.code">
        <div v-if="editing" class="erp-input-ro">{{ editing.code }}</div>
        <input v-else id="st-code" v-model="form.code" class="erp-input uppercase" maxlength="20" placeholder="Made from the name" />
      </FormField>
      <div class="flex flex-col gap-1.5 text-xs font-medium text-erp-muted">
        <span class="flex items-center justify-between">Colour <span v-if="form.name.trim()" class="erp-type-chip" :data-color="form.color">{{ form.name.trim() }}</span></span>
        <div class="flex flex-wrap gap-2" role="radiogroup" aria-label="Colour">
          <button
            v-for="c in data?.colors ?? []"
            :key="c"
            type="button"
            role="radio"
            class="erp-type-pick"
            :data-color="c"
            :class="{ on: form.color === c }"
            :aria-checked="form.color === c"
            @click="form.color = c"
          >
            {{ COLOR_NAMES[c] }}
          </button>
        </div>
        <span v-if="errors.color" class="text-note-error-text" role="alert">{{ errors.color }}</span>
      </div>
      <span class="inline-flex items-center gap-2 text-[13px] font-medium">
        <SwitchToggle v-model="form.asksFair" label="Picks the fair" />{{ form.asksFair ? 'Orders of this type pick the fair they were sold at' : 'No fair asked' }}
      </span>
      <p v-if="form.asksFair" class="-mt-2 m-0 text-xs text-erp-muted">
        The fairs are the gift events (Core › Gift Events) open on the order's date, until their Valid until. Once any type picks the fair, gift event gifts go only to orders of such a type.
      </p>
      <span v-if="editing" class="inline-flex items-center gap-2 text-[13px] font-medium">
        <SwitchToggle v-model="form.isActive" label="Active" />{{ form.isActive ? 'Active' : 'Inactive: new orders can no longer pick it' }}
      </span>
      <p v-if="editing" class="m-0 text-[13px] text-erp-muted">On {{ editing.orders }} order{{ editing.orders === 1 ? '' : 's' }}.</p>
    </div>
    <template #footer>
      <button v-if="editing && !editing.orders" type="button" class="erp-btn erp-btn-delete mr-auto" :disabled="saving" @click="remove">Delete</button>
      <button type="button" class="erp-btn erp-btn-secondary" @click="open = false">Cancel</button>
      <button type="button" class="erp-btn erp-btn-primary" :disabled="saving" @click="save">{{ editing ? 'Save' : 'Add sales type' }}</button>
    </template>
  </Dialog>
</template>
