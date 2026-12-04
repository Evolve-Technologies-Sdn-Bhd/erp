<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useToast } from 'primevue/usetoast'
import { ApiError } from '@/api/http'
import FormField from '@/components/erp/FormField.vue'
import NoticeBanner from '@/components/erp/NoticeBanner.vue'
import PageHeader from '@/components/erp/PageHeader.vue'
import SideCard from '@/components/erp/SideCard.vue'
import { configSettingsApi } from '../api/config'
import type { EmailSendersView, SenderPair } from '../types'

/**
 * A16 · Email Sending (3 Dec 2026, the client's decision): every email to customers and suppliers comes from the company's
 * addresses, never a user's own (users' addresses are for signing in only). A default for the company; where needed one
 * per branch and one per kind of email. The kind wins over the branch, the branch over the company; Reply-To the same,
 * and it falls back to From. Emails are logged until the mail service is connected.
 */
const toast = useToast()
const data = ref<EmailSendersView | null>(null)
const company = reactive({ from: '', replyTo: '' })
const branches = ref<{ code: string; name: string; from: string; replyTo: string }[]>([])
const kinds = ref<{ key: string; label: string; from: string; replyTo: string }[]>([])
const errors = ref<Record<string, string>>({})
const saving = ref(false)
const editable = computed(() => Boolean(data.value?.allowedActions.includes('edit')))
const test = reactive({ to: '', kind: '', branchCode: '' })
const testing = ref(false)

function fill(v: EmailSendersView) {
  data.value = v
  Object.assign(company, { from: v.company.from ?? '', replyTo: v.company.replyTo ?? '' })
  branches.value = v.branches.map((b) => ({ code: b.code, name: b.name, from: b.from ?? '', replyTo: b.replyTo ?? '' }))
  kinds.value = v.kinds.map((k) => ({ key: k.key, label: k.label, from: k.from ?? '', replyTo: k.replyTo ?? '' }))
  errors.value = {}
}
onMounted(async () => fill(await configSettingsApi.emailSenders()))

const pair = (p: { from: string; replyTo: string }): SenderPair => ({ from: p.from.trim() || null, replyTo: p.replyTo.trim() || null })
const keep = <R extends { from: string; replyTo: string }>(rows: R[], key: (r: R) => string) =>
  Object.fromEntries(rows.filter((r) => r.from.trim() || r.replyTo.trim()).map((r) => [key(r), pair(r)]))

/** What an email of a kind and branch would come from, as the server works it out: for the page's own preview. */
function fromFor(kind: string, branch: string): string {
  const k = kinds.value.find((x) => x.key === kind)
  const b = branches.value.find((x) => x.code === branch)
  return k?.from.trim() || (kind !== 'SYSTEM' && b?.from.trim()) || company.from.trim() || 'not set'
}

async function save() {
  saving.value = true
  errors.value = {}
  try {
    const saved = await configSettingsApi.saveEmailSenders({
      company: pair(company),
      branches: keep(branches.value, (r) => r.code),
      kinds: keep(kinds.value, (r) => r.key),
      version: data.value!.version,
    })
    fill(saved)
    toast.add({ severity: 'success', summary: 'Email sending saved', life: 3000 })
  } catch (error) {
    if (error instanceof ApiError) errors.value = error.fieldErrors
  } finally {
    saving.value = false
  }
}

async function sendTest() {
  testing.value = true
  try {
    const r = await configSettingsApi.testEmail({ to: test.to.trim(), kind: test.kind || undefined, branchCode: test.branchCode || undefined })
    toast.add({ severity: 'success', summary: `Test logged: from ${r.from} to ${r.to}`, detail: `Replies go to ${r.replyTo}. ${r.note}`, life: 6000 })
  } catch (error) {
    if (error instanceof ApiError) errors.value = { ...errors.value, ...error.fieldErrors }
  } finally {
    testing.value = false
  }
}
</script>

<template>
  <div v-if="!data" class="erp-card px-6 py-10 text-center text-[13px] text-erp-muted">Loading…</div>
  <div v-else class="grid grow items-start gap-4 grid-cols-[minmax(0,1fr)_320px]">
    <section class="flex min-w-0 flex-col gap-4">
      <PageHeader title="Email Sending" subtitle="Emails to customers and suppliers come from the company's addresses, never from a user's own. Users' addresses are for signing in only." />
      <NoticeBanner kind="info">Emails are written to the email log with these addresses until the mail service is connected.</NoticeBanner>

      <section class="erp-card flex flex-col gap-3 px-5 py-[18px]">
        <h2 class="m-0 text-[15px] font-bold">Company</h2>
        <p class="m-0 text-xs text-erp-muted">Every email comes from here unless its branch or its kind has its own address below. Sign-in and password emails always come from here.</p>
        <div class="grid grid-cols-2 gap-3">
          <FormField label="From" for="es-from" :error="errors['company.from']">
            <input id="es-from" v-model="company.from" class="erp-input" type="email" maxlength="150" placeholder="sales@yourcompany.com" :disabled="!editable" />
          </FormField>
          <FormField label="Reply-To (optional)" for="es-reply" :error="errors['company.replyTo']">
            <input id="es-reply" v-model="company.replyTo" class="erp-input" type="email" maxlength="150" placeholder="Same as From" :disabled="!editable" />
          </FormField>
        </div>
      </section>

      <section class="erp-card flex flex-col gap-3 px-5 py-[18px]">
        <h2 class="m-0 text-[15px] font-bold">By branch (optional)</h2>
        <p class="m-0 text-xs text-erp-muted">A branch with its own address sends its documents from it. Leave empty to use the company's.</p>
        <table class="erp-table">
          <thead><tr><th>Branch</th><th>From</th><th>Reply-To</th></tr></thead>
          <tbody>
            <tr v-for="b in branches" :key="b.code">
              <td class="whitespace-nowrap"><span class="font-semibold">{{ b.name }}</span> <span class="text-xs text-erp-muted">{{ b.code }}</span></td>
              <td>
                <input v-model="b.from" class="erp-input h-8" type="email" maxlength="150" :placeholder="company.from || 'Company'" :disabled="!editable" :aria-label="`From, ${b.name}`" />
                <span v-if="errors[`branches.${b.code}.from`]" class="text-xs text-note-error-text">{{ errors[`branches.${b.code}.from`] }}</span>
              </td>
              <td><input v-model="b.replyTo" class="erp-input h-8" type="email" maxlength="150" placeholder="Same as From" :disabled="!editable" :aria-label="`Reply-To, ${b.name}`" /></td>
            </tr>
          </tbody>
        </table>
      </section>

      <section class="erp-card flex flex-col gap-3 px-5 py-[18px]">
        <h2 class="m-0 text-[15px] font-bold">By kind of email (optional)</h2>
        <p class="m-0 text-xs text-erp-muted">A kind with its own address always uses it, whatever the branch: for example invoices from the accounts address. Emails to suppliers are here too.</p>
        <table class="erp-table">
          <thead><tr><th>Email</th><th>From</th><th>Reply-To</th></tr></thead>
          <tbody>
            <tr v-for="k in kinds" :key="k.key">
              <td>{{ k.label }}</td>
              <td>
                <input v-model="k.from" class="erp-input h-8" type="email" maxlength="150" placeholder="Branch or company" :disabled="!editable" :aria-label="`From, ${k.label}`" />
                <span v-if="errors[`kinds.${k.key}.from`]" class="text-xs text-note-error-text">{{ errors[`kinds.${k.key}.from`] }}</span>
              </td>
              <td><input v-model="k.replyTo" class="erp-input h-8" type="email" maxlength="150" placeholder="Same as From" :disabled="!editable" :aria-label="`Reply-To, ${k.label}`" /></td>
            </tr>
          </tbody>
        </table>
      </section>

      <div v-if="editable" class="flex justify-end">
        <button type="button" class="erp-btn erp-btn-primary" :disabled="saving" @click="save">Save</button>
      </div>
    </section>

    <div class="flex flex-col gap-4">
      <SideCard title="Which address is used">
        <p class="m-0 text-[13px] text-erp-subtle">The kind of email first, then the document's branch, then the company. Reply-To follows the same order and, when empty, is the From address.</p>
      </SideCard>
      <SideCard v-if="editable" title="Send test email">
        <div class="flex flex-col gap-3">
          <FormField label="Send to" for="es-test-to">
            <input id="es-test-to" v-model="test.to" class="erp-input" type="email" placeholder="you@yourcompany.com" />
          </FormField>
          <FormField label="As this kind (optional)" for="es-test-kind">
            <select id="es-test-kind" v-model="test.kind" class="erp-input">
              <option value="">Company default</option>
              <option v-for="k in kinds" :key="k.key" :value="k.key">{{ k.label }}</option>
            </select>
          </FormField>
          <FormField label="From this branch (optional)" for="es-test-branch">
            <select id="es-test-branch" v-model="test.branchCode" class="erp-input">
              <option value="">Any</option>
              <option v-for="b in branches" :key="b.code" :value="b.code">{{ b.name }}</option>
            </select>
          </FormField>
          <p class="m-0 text-xs text-erp-muted">It would come from <strong>{{ fromFor(test.kind, test.branchCode) }}</strong> once saved.</p>
          <button type="button" class="erp-btn erp-btn-secondary" :disabled="testing || !test.to.trim()" @click="sendTest">Send test email</button>
        </div>
      </SideCard>
    </div>
  </div>
</template>
