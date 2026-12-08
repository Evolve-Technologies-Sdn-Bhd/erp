<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useToast } from 'primevue/usetoast'
import { ApiError } from '@/api/http'
import FormField from '@/components/erp/FormField.vue'
import PageHeader from '@/components/erp/PageHeader.vue'
import SwitchToggle from '@/components/erp/SwitchToggle.vue'
import { coreSettingsApi } from '../api/core'
import { loadCustomerSettings } from '../customerSettings'
import type { CustomerSettings, CustomerSettingsView } from '../types'

/** C18 · Customer Settings: how this company keeps its customers. Everything is off for a company that leaves it alone. */
const toast = useToast()
const data = ref<CustomerSettingsView | null>(null)
const draft = ref<CustomerSettings & { newCreditLimitText: string } | null>(null)
const errors = ref<Record<string, string>>({})
const saving = ref(false)

type Switch = 'namesInCapitals' | 'malaysianPhones' | 'simpleCredit' | 'areaNotBranch' | 'postcodeRequired'
const SWITCHES: { key: Switch; label: string; hint: string }[] = [
  { key: 'namesInCapitals', label: 'Customer names in capitals', hint: 'However a name is typed, it is kept in capitals: CHONG CHEE HAN.' },
  { key: 'malaysianPhones', label: 'Malaysian phone numbers', hint: 'The phone is typed after a fixed +60 and kept as +60… A number already on file is named as soon as it is typed.' },
  { key: 'areaNotBranch', label: 'Customers by area', hint: "The list and the form show the area, and every customer needs one, also one a salesperson adds on an order. The branch follows the customer's sales agent by itself, so each branch still sees its own customers." },
  { key: 'postcodeRequired', label: 'New customers need a postcode', hint: "Every new customer needs the postcode of their address. With the postcode list (Setup › Postcodes), the postcode fills in the state and the area." },
  { key: 'simpleCredit', label: 'Simple credit', hint: "No overdue limit, no credit-checked choice and no price list on the customer: the company's own price list is used." },
]

const fromView = (v: CustomerSettingsView) => ({
  namesInCapitals: v.namesInCapitals,
  malaysianPhones: v.malaysianPhones,
  simpleCredit: v.simpleCredit,
  areaNotBranch: v.areaNotBranch,
  postcodeRequired: v.postcodeRequired,
  newCreditTermDays: v.newCreditTermDays,
  newCreditLimit: v.newCreditLimit,
  newCreditLimitText: v.newCreditLimit ?? '',
})

onMounted(async () => {
  data.value = await coreSettingsApi.customers()
  draft.value = fromView(data.value)
})

const canManage = computed(() => data.value?.allowedActions.includes('edit') ?? false)
const dirty = computed(() => {
  if (!data.value || !draft.value) return false
  const a = fromView(data.value)
  const b = draft.value
  return SWITCHES.some((s) => a[s.key] !== b[s.key]) || a.newCreditTermDays !== b.newCreditTermDays || a.newCreditLimitText.trim() !== b.newCreditLimitText.trim()
})

function reset() {
  if (data.value) draft.value = fromView(data.value)
  errors.value = {}
}

async function save() {
  if (!data.value || !draft.value) return
  saving.value = true
  errors.value = {}
  try {
    const d = draft.value
    data.value = await coreSettingsApi.saveCustomers({
      namesInCapitals: d.namesInCapitals,
      malaysianPhones: d.malaysianPhones,
      simpleCredit: d.simpleCredit,
      areaNotBranch: d.areaNotBranch,
      postcodeRequired: d.postcodeRequired,
      newCreditTermDays: d.newCreditTermDays,
      newCreditLimit: d.newCreditLimitText.trim() || null,
      version: data.value.version,
    })
    draft.value = fromView(data.value)
    await loadCustomerSettings(true)
    toast.add({ severity: 'success', summary: 'Customer settings saved', life: 3000 })
  } catch (error) {
    if (error instanceof ApiError) errors.value = error.fieldErrors
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div v-if="!data || !draft" class="erp-card px-6 py-10 text-center text-[13px] text-erp-muted">Loading…</div>

  <template v-else>
    <PageHeader title="Customer Settings">
      <template #subtitle>How your company keeps its customers. Everything here is off for a company that keeps Core as it is.</template>
      <template v-if="canManage" #actions>
        <button type="button" class="erp-btn erp-btn-secondary" :disabled="!dirty || saving" @click="reset">Cancel</button>
        <button type="button" class="erp-btn erp-btn-add" :disabled="!dirty || saving" @click="save">Save changes</button>
      </template>
    </PageHeader>

    <section class="erp-card flex flex-col gap-3 px-5 py-[18px]">
      <h2 class="m-0 text-[15px] font-bold">Customers</h2>
      <div class="flex flex-col">
        <div v-for="s in SWITCHES" :key="s.key" class="flex items-center justify-between gap-4 border-b border-erp-row py-3 last:border-b-0">
          <span><span class="block text-[13px] font-bold">{{ s.label }}</span><span class="text-xs text-erp-subtle">{{ s.hint }}</span></span>
          <SwitchToggle v-model="draft[s.key]" :label="s.label" :disabled="!canManage" />
        </div>
      </div>
      <p class="m-0 text-xs text-erp-muted">A change applies to customers saved from now on. Customers already on file keep what they have until they are next saved.</p>
    </section>

    <section class="erp-card flex flex-col gap-3 px-5 py-[18px]">
      <h2 class="m-0 text-[15px] font-bold">New customers</h2>
      <div class="grid max-w-[640px] grid-cols-2 gap-x-[18px] gap-y-3.5">
        <FormField label="Credit term" for="newTerm" :error="errors.newCreditTermDays">
          <select id="newTerm" v-model="draft.newCreditTermDays" class="erp-input" :disabled="!canManage">
            <option :value="null">As the office picks (30 days)</option>
            <option v-for="t in data.creditTerms" :key="t.days" :value="t.days">{{ t.name }}</option>
          </select>
        </FormField>
        <FormField label="Credit limit (RM)" for="newLimit" :error="errors.newCreditLimit">
          <input id="newLimit" v-model="draft.newCreditLimitText" class="erp-input" inputmode="decimal" placeholder="No limit" :disabled="!canManage" />
        </FormField>
      </div>
      <p class="m-0 text-xs text-erp-muted">Every new customer starts with these, whether the office adds it or a salesperson adds it on an order. This default limit needs no credit rights; a different one does.</p>
      <p v-if="!canManage" class="m-0 text-xs text-erp-muted">Only someone who keeps Core's setup lists can change these.</p>
    </section>
  </template>
</template>
