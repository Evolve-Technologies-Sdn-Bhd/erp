<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useToast } from 'primevue/usetoast'
import { ChevronDown, ChevronLeft, ChevronRight, Divide, Info, Search, X } from '@lucide/vue'
import { ApiError } from '@/api/http'
import KpiCard from '@/components/erp/KpiCard.vue'
import NoticeBanner from '@/components/erp/NoticeBanner.vue'
import PageHeader from '@/components/erp/PageHeader.vue'
import { useSession } from '@/composables/useSession'
import { formatRm } from '@/utils/format'
import { sumMoney } from '@/utils/money'
import { salesTargetsApi } from '../api/sales'
import { salesFlow } from '../flow'
import type { SalesTargets, TargetBranch, TargetProgress } from '../types'

/**
 * S38 · Sales Targets (phase 5): each branch's target for a month, split between its salespeople. Since 8 Dec 2026 it
 * also shows how far each one has got (released orders this month, and fully paid by verified receipts, counted as the
 * phone's Sales home counts them), with a card per branch that folds open, search, and Save only when something
 * changed. Read by anyone in Sales; set by whoever holds sales.target.manage. Saved one branch at a time, as before.
 */
const toast = useToast()
const { today } = useSession()
const month = ref('')
const data = ref<SalesTargets | null>(null)
const loading = ref(false)
const saving = ref('')
/** What is typed, per branch: its own target and each salesperson's. */
const forms = reactive<Record<string, { amount: string; agents: Record<string, string> }>>({})
const errors = reactive<Record<string, Record<string, string>>>({})
/** Branches folded open. */
const open = reactive<Record<string, boolean>>({})
const query = ref('')
type Show = 'all' | 'none' | 'unsplit'
const show = ref<Show>('all')

watch(today, (t) => t && !month.value && (month.value = t.slice(0, 7)), { immediate: true })

const shift = (m: string, by: number) => {
  const [y, mo] = m.split('-').map(Number) as [number, number]
  const d = new Date(Date.UTC(y, mo - 1 + by, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

function fill(b: TargetBranch) {
  forms[b.code] = { amount: b.amount ?? '', agents: Object.fromEntries(b.agents.map((a) => [a.code, a.amount ?? ''])) }
  errors[b.code] = {}
}

async function load() {
  if (!month.value) return
  loading.value = true
  try {
    const view = await salesTargetsApi.view(month.value)
    view.branches.forEach(fill)
    // With one or two branches, show them open; with many, start folded.
    if (view.branches.length <= 2) view.branches.forEach((b) => (open[b.code] = true))
    data.value = view
  } finally {
    loading.value = false
  }
}
watch(month, load, { immediate: true })

const canManage = computed(() => Boolean(data.value?.canManage))
const showPaid = computed(() => salesFlow.value.useReceipts)
const isThisMonth = computed(() => Boolean(today.value) && month.value === today.value.slice(0, 7))

// ── Preview sums (the server works them out again on save) ──
const num = (v: string) => (v.trim() ? Number(v.replace(/,/g, '')) : 0)
function split(b: TargetBranch) {
  const f = forms[b.code]
  if (!f) return { allocated: 0, target: null as number | null, left: null as number | null }
  const allocated = Object.values(f.agents).reduce((s, v) => s + (Number.isFinite(num(v)) ? num(v) : 0), 0)
  const target = f.amount.trim() ? num(f.amount) : null
  return { allocated, target, left: target === null ? null : target - allocated }
}
const splitPct = (b: TargetBranch) => {
  const s = split(b)
  return s.target ? Math.min(100, Math.round((s.allocated / s.target) * 100)) : 0
}
const dirty = (b: TargetBranch) => {
  const f = forms[b.code]
  if (!f) return false
  return f.amount !== (b.amount ?? '') || b.agents.some((a) => (f.agents[a.code] ?? '') !== (a.amount ?? ''))
}
/** The branch target shared out evenly between its salespeople, to the sen; the last one takes what is left. */
function splitEvenly(b: TargetBranch) {
  const f = forms[b.code]
  if (!f || !b.agents.length || !f.amount.trim()) return
  const sen = Math.round(num(f.amount) * 100)
  const each = Math.floor(sen / b.agents.length)
  b.agents.forEach((a, i) => {
    const part = i === b.agents.length - 1 ? sen - each * (b.agents.length - 1) : each
    f.agents[a.code] = (part / 100).toFixed(2)
  })
}

// ── The page's numbers ──
const branches = computed(() => data.value?.branches ?? [])
const kpis = computed(() => {
  const list = branches.value
  const target = sumMoney(list.map((b) => b.amount ?? '0'))
  const ordered = sumMoney(list.map((b) => b.ordered.total))
  const paid = sumMoney(list.map((b) => b.paid.total))
  const pct = (v: string) => (Number(target) > 0 ? Math.round((Number(v) / Number(target)) * 100) : null)
  return { target, ordered, paid, orderedPct: pct(ordered), paidPct: pct(paid), withTarget: list.filter((b) => b.amount).length, count: list.length }
})

const words = computed(() => query.value.trim().toLowerCase().split(/\s+/).filter(Boolean))
const shown = computed(() =>
  branches.value.filter((b) => {
    if (show.value === 'none' && b.amount) return false
    if (show.value === 'unsplit' && (!b.amount || (split(b).left ?? 0) === 0)) return false
    if (!words.value.length) return true
    const text = [b.code, b.name, ...b.agents.flatMap((a) => [a.code, a.name])].join(' ').toLowerCase()
    return words.value.every((w) => text.includes(w))
  }),
)
const FILTERS: { key: Show; label: string }[] = [
  { key: 'all', label: 'All branches' },
  { key: 'none', label: 'No target yet' },
  { key: 'unsplit', label: 'Split not finished' },
]
const filterCount = (k: Show) =>
  k === 'all' ? branches.value.length : k === 'none' ? branches.value.filter((b) => !b.amount).length : branches.value.filter((b) => b.amount && (split(b).left ?? 0) !== 0).length

// ── Small helpers for the look ──
const initials = (name: string) =>
  name
    .replace(/^[A-Z]+-/, '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('')
const barWidth = (p: TargetProgress) => `${Math.min(100, p.pct ?? 0)}%`
/** Behind, getting there, or reached: the colour of a progress bar. */
const tone = (p: TargetProgress) => (p.pct === null ? 'none' : p.pct >= 100 ? 'done' : p.pct >= 50 ? 'mid' : 'low')

async function save(b: TargetBranch) {
  const f = forms[b.code]
  if (!f) return
  saving.value = b.code
  errors[b.code] = {}
  try {
    const saved = await salesTargetsApi.save({
      month: month.value,
      branchCode: b.code,
      amount: f.amount.trim() || null,
      agents: b.agents.map((a) => ({ agentCode: a.code, amount: (f.agents[a.code] ?? '').trim() || null })),
      version: b.version,
    })
    saved.branches.forEach(fill)
    data.value = saved
    toast.add({ severity: 'success', summary: `${b.name} targets saved`, detail: saved.monthText, life: 3000 })
  } catch (error) {
    if (error instanceof ApiError) {
      const fields = error.fieldErrors
      // agents[2].amount → the salesperson's code, so the message shows under their row.
      errors[b.code] = Object.fromEntries(
        Object.entries(fields).map(([k, v]) => {
          const m = /^agents\[(\d+)\]\./.exec(k)
          return [m ? (b.agents[Number(m[1])]?.code ?? k) : k, v]
        }),
      )
      if (error.status === 409) await load()
    }
  } finally {
    saving.value = ''
  }
}
const undo = (b: TargetBranch) => fill(b)
</script>

<template>
  <section class="flex min-w-0 flex-col gap-4">
    <PageHeader title="Sales Targets" subtitle="Each branch's target for the month, split between its salespeople, and how far they have got.">
      <template #actions>
        <div class="tg-month" role="group" aria-label="Month">
          <button type="button" aria-label="Previous month" @click="month = shift(month, -1)"><ChevronLeft :size="16" aria-hidden="true" /></button>
          <span>{{ data?.monthText ?? month }}</span>
          <button type="button" aria-label="Next month" @click="month = shift(month, 1)"><ChevronRight :size="16" aria-hidden="true" /></button>
        </div>
        <button v-if="today && !isThisMonth" type="button" class="erp-btn erp-btn-secondary" @click="month = today.slice(0, 7)">This month</button>
      </template>
    </PageHeader>

    <NoticeBanner v-if="data && !canManage" kind="info">You can see the targets. Setting them needs the <em>Sales target · Set</em> permission (Configuration › Roles).</NoticeBanner>

    <!-- The month at a glance -->
    <div v-if="data && branches.length" class="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <KpiCard label="Target" :value="formatRm(kpis.target)" :sub="`${kpis.withTarget} of ${kpis.count} branches have one`" />
      <KpiCard label="Ordered this month" :tone="(kpis.orderedPct ?? 0) >= 100 ? 'success' : 'default'" :value="formatRm(kpis.ordered)" :sub="kpis.orderedPct === null ? 'No target to compare' : `${kpis.orderedPct}% of the target`" />
      <KpiCard v-if="showPaid" label="Fully paid" :value="formatRm(kpis.paid)" :sub="kpis.paidPct === null ? 'Verified official receipts' : `${kpis.paidPct}% of the target`" />
      <KpiCard label="Salespeople" :value="String(branches.reduce((n, b) => n + b.agents.length, 0))" :sub="`in ${kpis.count} branch${kpis.count === 1 ? '' : 'es'}`" />
    </div>

    <!-- Find a branch or a salesperson -->
    <div v-if="data && branches.length" class="flex flex-wrap items-center gap-3">
      <label class="tg-search">
        <Search :size="15" aria-hidden="true" />
        <input v-model="query" type="search" placeholder="Search branch or salesperson…" aria-label="Search branch or salesperson" />
        <button v-if="query" type="button" aria-label="Clear the search" @click="query = ''"><X :size="13" aria-hidden="true" /></button>
      </label>
      <div class="flex flex-wrap gap-1.5" role="tablist" aria-label="Show">
        <button v-for="f in FILTERS" :key="f.key" type="button" role="tab" class="tg-chip" :class="{ on: show === f.key }" :aria-selected="show === f.key" @click="show = f.key">
          {{ f.label }}<span>{{ filterCount(f.key) }}</span>
        </button>
      </div>
      <span class="ml-auto inline-flex items-center gap-1.5 text-xs text-erp-muted">
        <Info :size="13" aria-hidden="true" />Ordered: released orders dated this month<template v-if="showPaid">. Fully paid: by verified official receipts</template>.
      </span>
    </div>

    <p v-if="loading && !data" class="m-0 text-sm text-erp-muted">Loading…</p>
    <p v-if="data && !branches.length" class="m-0 text-sm text-erp-muted">You work in no branch, so there are no targets to show.</p>
    <p v-else-if="data && !shown.length" class="m-0 rounded-xl border border-dashed border-erp-border px-4 py-8 text-center text-sm text-erp-muted">No branch matches. <button type="button" class="erp-link cursor-pointer border-0 bg-transparent p-0" @click="query = ''; show = 'all'">Show all branches</button></p>

    <!-- One card per branch -->
    <article v-for="b in shown" :key="b.code" class="tg-branch" :class="{ open: open[b.code], dirty: dirty(b) }">
      <button type="button" class="tg-head" :aria-expanded="Boolean(open[b.code])" @click="open[b.code] = !open[b.code]">
        <span class="tg-code">{{ b.code }}</span>
        <span class="min-w-0 flex-1 text-left">
          <span class="block truncate text-[15px] font-bold">{{ b.name }}</span>
          <span class="block text-xs text-erp-muted">{{ b.agents.length }} {{ b.agents.length === 1 ? 'salesperson' : 'salespeople' }}<template v-if="dirty(b)"> · <span class="font-semibold text-attention">not saved</span></template></span>
        </span>
        <span class="tg-head-progress">
          <span class="flex justify-between text-[11px] text-erp-muted">
            <span>Ordered {{ formatRm(b.ordered.total) }}</span>
            <span class="font-semibold" :class="`t-${tone(b.ordered)}`">{{ b.ordered.pct === null ? '—' : `${b.ordered.pct}%` }}</span>
          </span>
          <span class="tg-bar"><span :class="`t-${tone(b.ordered)}`" :style="{ width: barWidth(b.ordered) }" /></span>
        </span>
        <span class="tg-head-target">
          <span class="block text-[11px] text-erp-muted">Target</span>
          <span class="block text-[15px] font-bold">{{ b.amount ? formatRm(b.amount) : 'Not set' }}</span>
        </span>
        <ChevronDown :size="18" aria-hidden="true" class="tg-chev" />
      </button>

      <div v-if="open[b.code] && forms[b.code]" class="tg-body">
        <!-- The branch's own target -->
        <div class="tg-own">
          <label :for="`tg-${b.code}`" class="text-[13px] font-semibold">Branch target</label>
          <div v-if="canManage" class="tg-money" :class="{ bad: errors[b.code]?.amount }">
            <span>RM</span>
            <input :id="`tg-${b.code}`" v-model="forms[b.code]!.amount" inputmode="decimal" placeholder="No target" :aria-invalid="Boolean(errors[b.code]?.amount)" />
          </div>
          <span v-else class="text-[15px] font-bold">{{ b.amount ? formatRm(b.amount) : 'No target' }}</span>
          <button v-if="canManage && b.agents.length" type="button" class="erp-btn erp-btn-secondary" :disabled="!forms[b.code]!.amount.trim()" title="Share the branch target equally" @click="splitEvenly(b)">
            <Divide :size="14" aria-hidden="true" />Split evenly
          </button>
          <span v-if="errors[b.code]?.amount" class="text-xs font-medium text-note-error-text" role="alert">{{ errors[b.code]!.amount }}</span>
        </div>

        <!-- Its salespeople -->
        <ul class="tg-people">
          <li v-for="a in b.agents" :key="a.code" class="tg-person">
            <span class="tg-avatar" aria-hidden="true">{{ initials(a.name) }}</span>
            <span class="min-w-0">
              <span class="block truncate text-[13px] font-semibold" :title="a.name">{{ a.name }}</span>
              <span class="block text-[11px] text-erp-muted">{{ a.code }}</span>
            </span>
            <span class="tg-person-progress">
              <span class="flex justify-between gap-2 text-[11px] text-erp-muted">
                <span>Ordered {{ formatRm(a.ordered.total) }} · {{ a.ordered.count }} order{{ a.ordered.count === 1 ? '' : 's' }}</span>
                <span class="font-semibold" :class="`t-${tone(a.ordered)}`">{{ a.ordered.pct === null ? '—' : `${a.ordered.pct}%` }}</span>
              </span>
              <span class="tg-bar"><span :class="`t-${tone(a.ordered)}`" :style="{ width: barWidth(a.ordered) }" /></span>
              <span v-if="showPaid" class="flex justify-between gap-2 text-[11px] text-erp-muted">
                <span>Fully paid {{ formatRm(a.paid.total) }}</span>
                <span>{{ a.paid.pct === null ? '' : `${a.paid.pct}%` }}</span>
              </span>
              <span v-if="showPaid" class="tg-bar thin"><span class="t-paid" :style="{ width: barWidth(a.paid) }" /></span>
            </span>
            <span class="flex flex-col items-end gap-1">
              <span v-if="canManage" class="tg-money sm" :class="{ bad: errors[b.code]?.[a.code] }">
                <span>RM</span>
                <input v-model="forms[b.code]!.agents[a.code]" inputmode="decimal" placeholder="No target" :aria-label="`Target for ${a.name}`" :aria-invalid="Boolean(errors[b.code]?.[a.code])" />
              </span>
              <span v-else class="text-[13px] font-bold">{{ a.amount ? formatRm(a.amount) : '—' }}</span>
              <span v-if="errors[b.code]?.[a.code]" class="text-xs font-medium text-note-error-text" role="alert">{{ errors[b.code]![a.code] }}</span>
            </span>
          </li>
          <li v-if="!b.agents.length" class="px-1 py-3 text-[13px] text-erp-muted">No salesperson works in this branch.</li>
        </ul>

        <!-- How much of the branch target is shared out, and Save -->
        <footer class="tg-foot">
          <div class="min-w-0 flex-1">
            <div class="flex justify-between gap-2 text-xs">
              <span class="text-erp-muted">Shared out {{ formatRm(split(b).allocated.toFixed(2)) }}<template v-if="split(b).target !== null"> of {{ formatRm(split(b).target!.toFixed(2)) }}</template></span>
              <span v-if="split(b).left !== null" :class="split(b).left! < 0 ? 'font-semibold text-attention' : split(b).left === 0 ? 'font-semibold text-chip-done-text' : 'text-erp-muted'">
                {{ split(b).left! < 0 ? `${formatRm((-split(b).left!).toFixed(2))} over the branch target` : split(b).left === 0 ? 'All shared out' : `${formatRm(split(b).left!.toFixed(2))} left to share` }}
              </span>
            </div>
            <span class="tg-bar thin"><span :class="(split(b).left ?? 0) < 0 ? 't-low' : 't-split'" :style="{ width: `${splitPct(b)}%` }" /></span>
          </div>
          <template v-if="canManage">
            <button v-if="dirty(b)" type="button" class="erp-btn erp-btn-secondary" :disabled="saving === b.code" @click="undo(b)">Undo</button>
            <button type="button" class="erp-btn erp-btn-primary" :disabled="saving === b.code || !dirty(b)" @click="save(b)">{{ saving === b.code ? 'Saving…' : 'Save' }}</button>
          </template>
        </footer>
      </div>
    </article>
  </section>
</template>

<style scoped>
.tg-month {
  display: inline-flex;
  align-items: center;
  height: 36px;
  overflow: hidden;
  background: var(--erp-card);
  border: 1px solid var(--erp-border);
  border-radius: 10px;
}
.tg-month span {
  min-width: 140px;
  padding: 0 8px;
  font-size: 14px;
  font-weight: 700;
  text-align: center;
}
.tg-month button {
  display: grid;
  place-items: center;
  width: 34px;
  height: 100%;
  color: var(--erp-text);
  cursor: pointer;
  background: var(--erp-head-bg);
  border: 0;
}
.tg-month button:hover {
  color: var(--erp-on-dark);
  background: var(--mod-primary);
}
.tg-search {
  display: flex;
  gap: 8px;
  align-items: center;
  width: 320px;
  height: 36px;
  padding: 0 10px;
  color: var(--erp-muted);
  background: var(--erp-card);
  border: 1px solid var(--erp-border);
  border-radius: 10px;
}
.tg-search:focus-within {
  border-color: var(--mod-primary);
  box-shadow: 0 0 0 3px var(--mod-light);
}
.tg-search input {
  flex: 1;
  min-width: 0;
  font: inherit;
  font-size: 13px;
  color: var(--erp-text);
  background: transparent;
  border: 0;
  outline: none;
}
.tg-search button {
  display: grid;
  place-items: center;
  padding: 2px;
  color: var(--erp-muted);
  cursor: pointer;
  background: transparent;
  border: 0;
}
.tg-chip {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  padding: 5px 12px;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--erp-text);
  cursor: pointer;
  background: var(--erp-card);
  border: 1px solid var(--erp-border);
  border-radius: 999px;
}
.tg-chip span {
  min-width: 20px;
  padding: 0 6px;
  font-size: 11px;
  line-height: 18px;
  color: var(--erp-muted);
  text-align: center;
  background: var(--erp-head-bg);
  border-radius: 999px;
}
.tg-chip.on {
  color: var(--erp-on-dark);
  background: var(--mod-primary);
  border-color: var(--mod-primary);
}
.tg-chip.on span {
  color: var(--mod-primary);
  background: var(--erp-on-dark);
}
.tg-branch {
  overflow: hidden;
  background: var(--erp-card);
  border: 1px solid var(--erp-border);
  border-radius: 14px;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}
.tg-branch:hover {
  border-color: var(--mod-light-border);
}
.tg-branch.open {
  box-shadow: 0 10px 26px -18px var(--mod-glow);
}
.tg-branch.dirty {
  border-color: var(--attention-text);
}
.tg-head {
  display: flex;
  gap: 16px;
  align-items: center;
  width: 100%;
  padding: 14px 18px;
  font: inherit;
  color: var(--erp-text);
  cursor: pointer;
  background: transparent;
  border: 0;
}
.tg-code {
  display: grid;
  place-items: center;
  flex-shrink: 0;
  width: 46px;
  height: 46px;
  font-size: 12px;
  font-weight: 800;
  color: var(--erp-on-dark);
  background: linear-gradient(135deg, var(--mod-grad-from), var(--mod-grad-to));
  border-radius: 12px;
}
.tg-head-progress {
  display: flex;
  flex-direction: column;
  gap: 4px;
  width: 260px;
}
.tg-head-target {
  width: 150px;
  text-align: right;
}
.tg-chev {
  flex-shrink: 0;
  color: var(--erp-muted);
  transition: transform 0.15s ease;
}
.tg-branch.open .tg-chev {
  transform: rotate(180deg);
}
.tg-bar {
  display: block;
  height: 8px;
  overflow: hidden;
  background: var(--erp-head-bg);
  border-radius: 999px;
}
.tg-bar.thin {
  height: 5px;
}
.tg-bar > span {
  display: block;
  height: 100%;
  border-radius: 999px;
  transition: width 0.3s ease;
}
.t-none {
  background: var(--erp-border);
}
.t-low {
  color: var(--attention-text);
  background: var(--attention-text);
}
.t-mid {
  color: var(--mod-primary);
  background: var(--mod-primary);
}
.t-done {
  color: var(--chip-done-text);
  background: var(--chip-done-text);
}
.t-paid {
  background: var(--chip-done-text);
  opacity: 0.7;
}
.t-split {
  background: var(--mod-primary);
  opacity: 0.6;
}
span.t-low,
span.t-mid,
span.t-done {
  background: none;
}
.tg-bar > span.t-low {
  background: var(--attention-text);
}
.tg-bar > span.t-mid {
  background: var(--mod-primary);
}
.tg-bar > span.t-done {
  background: var(--chip-done-text);
}
.tg-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 4px 18px 16px;
  border-top: 1px solid var(--erp-border);
}
.tg-own {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
  padding-top: 12px;
}
.tg-money {
  display: flex;
  align-items: center;
  width: 200px;
  height: 38px;
  overflow: hidden;
  background: var(--erp-card);
  border: 1px solid var(--erp-border);
  border-radius: 10px;
}
.tg-money:focus-within {
  border-color: var(--mod-primary);
  box-shadow: 0 0 0 3px var(--mod-light);
}
.tg-money.bad {
  border-color: var(--note-error-text, var(--attention-text));
}
.tg-money > span {
  display: grid;
  place-items: center;
  height: 100%;
  padding: 0 10px;
  font-size: 12px;
  font-weight: 700;
  color: var(--erp-muted);
  background: var(--erp-head-bg);
  border-right: 1px solid var(--erp-border);
}
.tg-money input {
  flex: 1;
  min-width: 0;
  height: 100%;
  padding: 0 10px;
  font: inherit;
  font-size: 14px;
  font-weight: 700;
  color: var(--erp-text);
  text-align: right;
  background: transparent;
  border: 0;
  outline: none;
}
.tg-money.sm {
  width: 170px;
  height: 34px;
}
.tg-money.sm input {
  font-size: 13px;
}
.tg-people {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 0;
  margin: 0;
  list-style: none;
}
.tg-person {
  display: grid;
  grid-template-columns: 36px minmax(160px, 1.1fr) minmax(200px, 1.4fr) auto;
  gap: 14px;
  align-items: center;
  padding: 10px 12px;
  background: var(--erp-head-bg);
  border: 1px solid var(--erp-border);
  border-radius: 12px;
}
.tg-avatar {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  font-size: 12px;
  font-weight: 800;
  color: var(--mod-primary);
  background: var(--mod-light);
  border: 1px solid var(--mod-light-border);
  border-radius: 999px;
}
.tg-person-progress {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}
.tg-foot {
  display: flex;
  gap: 12px;
  align-items: center;
  padding-top: 4px;
}
@media (max-width: 900px) {
  .tg-head-progress {
    display: none;
  }
  .tg-person {
    grid-template-columns: 36px 1fr;
  }
}
</style>
