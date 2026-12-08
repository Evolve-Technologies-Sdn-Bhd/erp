<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import Column from 'primevue/column'
import Dialog from 'primevue/dialog'
import { useConfirm } from 'primevue/useconfirm'
import { useToast } from 'primevue/usetoast'
import { FileUp, Plus } from '@lucide/vue'
import { ApiError } from '@/api/http'
import DataList from '@/components/erp/DataList.vue'
import FormField from '@/components/erp/FormField.vue'
import ListBox from '@/components/erp/ListBox.vue'
import NoticeBanner from '@/components/erp/NoticeBanner.vue'
import PageHeader from '@/components/erp/PageHeader.vue'
import Pager from '@/components/erp/Pager.vue'
import { corePostcodesApi } from '../api/core'
import type { PostcodeImportAnswer, PostcodeRow, PostcodesData } from '../types'

/**
 * C26 · Postcodes (7 Dec 2026): a postcode's state and area, so typing a new customer's postcode fills in both.
 * Loaded from the company's workbook (every sheet: Postal Code, Location, State, Warehouse Code), then kept here.
 */
const toast = useToast()
const confirm = useConfirm()

const data = ref<PostcodesData | null>(null)
const loading = ref(false)
const q = ref('')
const area = ref('')
const page = ref(1)
const pageSize = ref(25)
const canEdit = computed(() => data.value?.allowedActions.includes('edit') ?? false)

async function load() {
  loading.value = true
  try {
    data.value = await corePostcodesApi.list({ q: q.value.trim() || undefined, area: area.value || undefined, page: page.value, pageSize: pageSize.value })
  } finally {
    loading.value = false
  }
}
onMounted(load)
let timer: ReturnType<typeof setTimeout> | undefined
watch(q, () => {
  clearTimeout(timer)
  timer = setTimeout(() => {
    page.value = 1
    void load()
  }, 300)
})
watch(area, () => {
  page.value = 1
  void load()
})

// ── Load the workbook: Check first (saves nothing), then Load ──
const file = ref<File | null>(null)
const answer = ref<PostcodeImportAnswer | null>(null)
const importing = ref(false)
const importError = ref('')

async function pick(event: Event) {
  const input = event.target as HTMLInputElement
  file.value = input.files?.[0] ?? null
  input.value = ''
  answer.value = null
  importError.value = ''
  if (file.value) await run('check')
}

async function run(step: 'check' | 'load') {
  if (!file.value) return
  importing.value = true
  importError.value = ''
  try {
    answer.value = await corePostcodesApi.importFile(file.value, step)
    if (step === 'load') {
      const areas = answer.value.newAreas.length ? `, ${answer.value.newAreas.length} areas added` : ''
      toast.add({ severity: 'success', summary: 'Postcodes loaded', detail: `${answer.value.counts.added} added, ${answer.value.counts.updated} updated${areas}`, life: 5000 })
      file.value = null
      await load()
    }
  } catch (error) {
    importError.value = error instanceof ApiError ? (Object.values(error.fieldErrors)[0] ?? error.message) : 'Cannot reach the server.'
  } finally {
    importing.value = false
  }
}

// ── One row ──
const open = ref(false)
const editing = ref<PostcodeRow | null>(null)
const form = reactive({ postcode: '', location: '', state: '', areaName: '' })
const errors = ref<Record<string, string>>({})
const saving = ref(false)

function edit(row: PostcodeRow | null) {
  editing.value = row
  Object.assign(form, row ? { postcode: row.postcode, location: row.location, state: row.state, areaName: row.areaName } : { postcode: '', location: '', state: '', areaName: '' })
  errors.value = {}
  open.value = true
}

async function save() {
  saving.value = true
  errors.value = {}
  try {
    if (editing.value) await corePostcodesApi.update(editing.value.id, { ...form })
    else await corePostcodesApi.create({ ...form })
    toast.add({ severity: 'success', summary: `Postcode ${form.postcode} saved`, life: 3000 })
    open.value = false
    await load()
  } catch (error) {
    if (error instanceof ApiError) errors.value = error.fieldErrors
  } finally {
    saving.value = false
  }
}

function remove(row: PostcodeRow) {
  confirm.require({
    header: `Remove ${row.postcode} ${row.location}?`,
    message: 'A new customer with this postcode then picks the state and area by hand. Customers already saved keep theirs.',
    acceptLabel: 'Remove',
    rejectLabel: 'Keep it',
    acceptClass: 'p-button-danger',
    accept: async () => {
      await corePostcodesApi.remove(row.id)
      toast.add({ severity: 'success', summary: `${row.postcode} ${row.location} removed`, life: 3000 })
      await load()
    },
  })
}
</script>

<template>
  <section class="flex min-w-0 flex-col gap-3.5">
    <PageHeader title="Postcodes" subtitle="A postcode's state and area. Typing a new customer's postcode fills in both, and the area decides which installers plan the job.">
      <template v-if="canEdit" #actions>
        <label class="erp-btn erp-btn-secondary cursor-pointer">
          <FileUp :size="14" aria-hidden="true" />Load from Excel
          <input type="file" accept=".xlsx" class="hidden" @change="pick" />
        </label>
        <button type="button" class="erp-btn erp-btn-add" @click="edit(null)"><Plus :size="14" :stroke-width="2.5" aria-hidden="true" />Add postcode</button>
      </template>
    </PageHeader>

    <section v-if="file || answer || importError" class="erp-card flex flex-col gap-3 px-5 py-4">
      <h2 class="m-0 text-[15px] font-bold">Load from Excel{{ file ? ` · ${file.name}` : '' }}</h2>
      <p class="m-0 text-xs text-erp-muted">Every sheet with the columns Postal Code, Location, State and Warehouse Code (or Area) is read. An area not on the Areas list yet is added with the postcodes. Loading adds and updates; postcodes the file leaves out stay.</p>
      <NoticeBanner v-if="importError" kind="error">{{ importError }}</NoticeBanner>
      <div v-if="importing" class="text-[13px] text-erp-muted">Reading…</div>
      <template v-else-if="answer">
        <p class="m-0 text-[13px]">
          {{ answer.sheets.length }} sheets, {{ answer.counts.rows.toLocaleString('en-MY') }} rows:
          <b>{{ answer.counts.added }}</b> to add, <b>{{ answer.counts.updated }}</b> to update, {{ answer.counts.unchanged }} unchanged,
          <b :class="answer.counts.problems ? 'text-note-error-text' : ''">{{ answer.counts.problems }}</b> with a problem.
          <template v-if="answer.loaded"> Loaded.</template>
        </p>
        <div v-if="answer.newAreas.length" class="flex flex-col gap-1 text-[13px]">
          <span><b>{{ answer.loaded ? 'Areas added' : 'Areas to add' }}:</b> {{ answer.newAreas.map((a) => (a.code ? `${a.name} (code ${a.code})` : a.name)).join(', ') }}</span>
          <NoticeBanner v-if="answer.newAreas.some((a) => !a.code)" kind="warning">
            {{ answer.newAreas.filter((a) => !a.code).map((a) => a.name).join(', ') }}: no short code yet (1 to 6 capitals and digits, used in document numbers like QUO-KL2026110001).
            {{ answer.loaded ? 'Give them one' : 'After loading, give them one' }} in
            <RouterLink to="/core/reference?list=areas" class="erp-link font-semibold">Reference Lists › Areas</RouterLink>, or orders for those areas cannot get a number.
          </NoticeBanner>
        </div>
        <NoticeBanner v-if="answer.skippedSheets.length" kind="warning">Not read (no postcode columns): {{ answer.skippedSheets.join(', ') }}.</NoticeBanner>
        <ul v-if="answer.problems.length" class="m-0 max-h-[220px] overflow-auto pl-5 text-xs">
          <li v-for="p in answer.problems" :key="`${p.sheet}-${p.row}`">Sheet {{ p.sheet }}, row {{ p.row }}{{ p.postcode ? ` (${p.postcode})` : '' }}: {{ p.message }}</li>
        </ul>
        <div v-if="!answer.loaded && file" class="flex gap-2">
          <button type="button" class="erp-btn erp-btn-add" :disabled="importing || !(answer.counts.added + answer.counts.updated + answer.newAreas.length)" @click="run('load')">
            Load {{ answer.counts.added + answer.counts.updated }} postcodes{{ answer.newAreas.length ? ` and ${answer.newAreas.length} areas` : '' }}
          </button>
          <button type="button" class="erp-btn erp-btn-secondary" @click="file = null; answer = null">Cancel</button>
        </div>
      </template>
    </section>

    <div class="flex flex-wrap items-center gap-2">
      <input v-model="q" class="erp-input max-w-[280px]" placeholder="Search postcode, place, state or area" />
      <select v-model="area" class="erp-input max-w-[220px]">
        <option value="">All areas</option>
        <option v-for="a in data?.areas ?? []" :key="a.name" :value="a.name">{{ a.name }} ({{ a.postcodes }})</option>
      </select>
      <span class="text-xs text-erp-muted">{{ data?.total.toLocaleString('en-MY') ?? 0 }} rows</span>
    </div>

    <ListBox>
      <DataList :rows="data?.items ?? []" :loading="loading" empty-text="No postcodes yet. Load the company's postcode workbook.">
        <Column header="Postcode" field="postcode" />
        <Column header="Place" field="location" />
        <Column header="State" field="state" />
        <Column header="Area" field="areaName" />
        <Column v-if="canEdit" header="" header-class="w-[150px]">
          <template #body="{ data: row }: { data: PostcodeRow }">
            <span class="flex justify-end gap-1.5">
              <button type="button" class="erp-btn erp-btn-secondary h-7 px-2 text-xs" @click="edit(row)">Edit</button>
              <button type="button" class="erp-btn erp-btn-secondary h-7 px-2 text-xs" @click="remove(row)">Remove</button>
            </span>
          </template>
        </Column>
      </DataList>
      <template #footer>
        <div v-if="data && data.total > data.pageSize" class="mt-auto flex items-center justify-end pt-2">
          <Pager :sizes="[25, 50, 100]" :page="data.page" :page-size="data.pageSize" :total="data.total" @size="(n) => { pageSize = n; page = 1; load() }" @change="(p) => { page = p; load() }" />
        </div>
      </template>
    </ListBox>
  </section>

  <Dialog v-model:visible="open" modal :header="editing ? `Postcode ${editing.postcode} ${editing.location}` : 'Add postcode'" :style="{ width: '460px' }">
    <div class="flex flex-col gap-3.5">
      <FormField label="Postcode" for="pc-postcode" :error="errors.postcode">
        <input id="pc-postcode" v-model="form.postcode" class="erp-input" inputmode="numeric" maxlength="5" placeholder="47100" />
      </FormField>
      <FormField label="Place" for="pc-location" :error="errors.location">
        <input id="pc-location" v-model="form.location" class="erp-input" maxlength="100" placeholder="PUCHONG" />
      </FormField>
      <FormField label="State" for="pc-state" :error="errors.state">
        <select id="pc-state" v-model="form.state" class="erp-input">
          <option value="" disabled>Pick the state</option>
          <option v-for="s in data?.states ?? []" :key="s" :value="s">{{ s }}</option>
        </select>
      </FormField>
      <FormField label="Area" for="pc-area" :error="errors.areaName">
        <select id="pc-area" v-model="form.areaName" class="erp-input">
          <option value="" disabled>Pick the area</option>
          <option v-for="a in (data?.areas ?? []).filter((x) => x.isActive)" :key="a.name" :value="a.name">{{ a.name }}</option>
        </select>
      </FormField>
    </div>
    <template #footer>
      <button type="button" class="erp-btn erp-btn-secondary" :disabled="saving" @click="open = false">Cancel</button>
      <button type="button" class="erp-btn erp-btn-add" :disabled="saving" @click="save">Save</button>
    </template>
  </Dialog>
</template>
