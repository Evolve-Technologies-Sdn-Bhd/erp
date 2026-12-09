<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import DatePicker from 'primevue/datepicker'
import { useConfirm } from 'primevue/useconfirm'
import { useToast } from 'primevue/usetoast'
import { ChevronDown, ChevronLeft, ChevronRight, Plus } from '@lucide/vue'
import NoticeBanner from '@/components/erp/NoticeBanner.vue'
import PageHeader from '@/components/erp/PageHeader.vue'
import { useSession } from '@/composables/useSession'
import { formatDate } from '@/utils/format'
import { serviceApi, serviceJobsApi } from '../api/service'
import type { Board, BoardJob, BoardRange, BoardWaiting, JobType, Person, RangeJob, SlotGroup } from '../types'
import { TYPE_BLOCK, TYPE_DOT } from './stages'

/**
 * V02 · Planning Board (SvcBoard.html, kept simple). The day view books: pick a job, then a free slot on someone who takes
 * that job and goes to its kind of site; every slot group that suits the job shows at once, each in its colour (3 Dec
 * 2026). Two jobs for one person can never overlap, an extended job keeps its person busy, and an overdue job is marked;
 * the server checks again on booking. Week and month show how full the days are; the Kanban shows the day's jobs by
 * stage (look only) or by person (drag a job to another person to give it to them, at the same time).
 * The client's feedback (3 Dec 2026): salesman group buttons, a calendar, jobs waiting in two lists (new, and postponed
 * to reschedule) each with its own search and sort, cards led by the sales order, and morning or afternoon asked for
 * (12 noon divides them; a slot that does not suit is marked, never refused).
 */
const route = useRoute()
const router = useRouter()

// ── Views and filters, kept in the address ────────────────────────────────────
type View = 'day' | 'week' | 'month' | 'kanban'
const VIEWS: { key: View; label: string }[] = [
  { key: 'day', label: 'Day' },
  { key: 'week', label: 'Week' },
  { key: 'month', label: 'Month' },
  { key: 'kanban', label: 'Kanban' },
]
const view = computed<View>(() => (VIEWS.some((v) => v.key === route.query.view) ? (route.query.view as View) : 'day'))
const kanbanBy = computed<'stage' | 'person'>(() => (route.query.kby === 'person' ? 'person' : 'stage'))

// The waiting lists show only the jobs that match; on the people's rows a job that does not match is dimmed, never
// hidden, so a busy slot never looks free.
type FilterKey = 'fq' | 'ftype' | 'fperson' | 'fstate' | 'fsite' | 'fcat' | 'fattn' | 'fgroup'
const FILTER_KEYS: FilterKey[] = ['fq', 'ftype', 'fperson', 'fstate', 'fsite', 'fcat', 'fattn', 'fgroup']
const filter = (k: FilterKey) => String(route.query[k] ?? '')
function setQuery(patch: Record<string, string | undefined>) {
  void router.replace({ query: { ...route.query, ...patch } })
}
const setFilter = (k: FilterKey, value: string) => setQuery({ [k]: value || undefined })
const searchText = ref(filter('fq'))
let searchTimer: ReturnType<typeof setTimeout> | undefined
watch(searchText, (v) => {
  clearTimeout(searchTimer)
  searchTimer = setTimeout(() => setFilter('fq', v.trim()), 300)
})
const anyFilter = computed(() => FILTER_KEYS.some((k) => filter(k)))
function clearFilters() {
  searchText.value = ''
  setQuery(Object.fromEntries(FILTER_KEYS.map((k) => [k, undefined])))
}
const NO_GROUP = '-'
/** Whether a job fits the filters (the person filter is applied to the rows). */
function fits(j: (BoardJob | BoardWaiting | RangeJob) & { salesGroup?: string | null }): boolean {
  const words = filter('fq').toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length && !words.every((w) => (j.findText ?? '').includes(w))) return false
  if (filter('ftype') && j.jobType !== filter('ftype')) return false
  if (filter('fstate') && j.state !== filter('fstate')) return false
  if (filter('fsite') && j.siteType !== filter('fsite')) return false
  if (filter('fcat') && j.categoryCode !== filter('fcat')) return false
  if (filter('fgroup') && (j.salesGroup ?? NO_GROUP) !== filter('fgroup')) return false
  if (filter('fattn') && !(j.overdue || j.atRisk || ('missingForBooking' in j && j.missingForBooking.length))) return false
  return true
}
const toast = useToast()
const confirm = useConfirm()
const { can } = useSession()

const board = ref<Board | null>(null)
const range = ref<BoardRange | null>(null)
const loading = ref(true)
const busy = ref(false)
/** The job being booked: one waiting on the left, or a booked one being moved (?job=). */
const picked = ref<(BoardWaiting & { moving?: boolean; bookedPerson?: string | null }) | null>(null)

const date = computed(() => (typeof route.query.date === 'string' ? route.query.date : ''))

// ── Dates ───────────────────────────────────────────────────────────────────
const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
const weekday = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay()
/** Monday of the week the day is in. */
const mondayOf = (iso: string) => addDays(iso, -((weekday(iso) + 6) % 7))
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const dayShort = (iso: string) => `${DAY_NAMES[weekday(iso)]} ${Number(iso.slice(8, 10))}`
const monthText = (iso: string) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`
const isoToDate = (iso: string) => (iso ? new Date(`${iso}T00:00:00`) : null)
const pad = (n: number) => String(n).padStart(2, '0')
const dateToIso = (value: unknown) => (value instanceof Date ? `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}` : '')

/** The day the board stands on: the address's, else today once the board has said what today is. */
const current = computed(() => date.value || board.value?.date || range.value?.today || '')
const weekDays = computed(() => (current.value ? Array.from({ length: 7 }, (_, i) => addDays(mondayOf(current.value), i)) : []))
/** Six weeks from the Monday on or before the 1st, as a calendar shows a month. */
const monthDays = computed(() => {
  if (!current.value) return []
  const first = `${current.value.slice(0, 8)}01`
  return Array.from({ length: 42 }, (_, i) => addDays(mondayOf(first), i))
})

async function load() {
  loading.value = true
  try {
    board.value = await serviceApi.board(date.value || undefined)
    if (view.value === 'week' || view.value === 'month') {
      const days = view.value === 'week' ? weekDays.value : monthDays.value
      range.value = await serviceApi.boardRange(days[0]!, days[days.length - 1]!)
    }
    await pickFromQuery()
  } finally {
    loading.value = false
  }
}
onMounted(load)
watch(() => [route.query.date, route.query.view], load)

/** ?job= picks a job when the board opens: from the job page's Book or Move. */
async function pickFromQuery() {
  const id = typeof route.query.job === 'string' ? route.query.job : null
  if (!id || picked.value?.id === id) return
  const waiting = board.value?.notBooked.find((j) => j.id === id)
  if (waiting) return pick(waiting)
  const j = await serviceJobsApi.get(id)
  if (j.stage !== 'BOOKED') return
  pick({
    id: j.id, docNo: j.docNo, jobType: j.jobType, typeLabel: j.typeLabel, customerName: j.customerName, area: j.area, salesOrderNo: j.salesOrderNo,
    preferredDate: j.preferredDate, afterStock: j.afterStock, whenText: j.whenText, version: j.version, asksForThisDay: false, moving: true, bookedPerson: j.booking?.personName ?? null,
    overdue: j.overdue, overdueSinceText: j.overdueSinceText, siteType: j.siteType, siteTypeLabel: j.siteTypeLabel, categoryCode: j.categoryCode, technicianGroup: j.technicianGroup ?? null,
    missingForBooking: j.missingForBooking, missingText: j.missingText, atRisk: j.atRisk, atRiskNote: j.atRiskNote,
  })
}

function pick(j: (BoardWaiting & { moving?: boolean; bookedPerson?: string | null }) | null) {
  picked.value = picked.value?.id === j?.id ? null : j
  if (picked.value && view.value !== 'day') setQuery({ view: undefined })
}

function goTo(d: string) {
  setQuery({ date: d || undefined })
}
function shift(step: number) {
  const base = current.value || board.value?.today || ''
  if (!base) return
  if (view.value === 'week') return goTo(addDays(base, step * 7))
  if (view.value === 'month') {
    const d = new Date(`${base.slice(0, 8)}01T00:00:00Z`)
    d.setUTCMonth(d.getUTCMonth() + step)
    return goTo(d.toISOString().slice(0, 10))
  }
  goTo(addDays(base, step))
}
const headline = computed(() => {
  if (!current.value) return ''
  if (view.value === 'week') return `${dayShort(weekDays.value[0]!)} – ${dayShort(weekDays.value[6]!)} ${monthText(weekDays.value[6]!)}`
  if (view.value === 'month') return monthText(current.value)
  return board.value ? `${board.value.dateText} ${board.value.date.slice(0, 4)}` : ''
})

/** The slot groups for a job: of its type, and for its kind of site when that is set (hacking or ceiling work may suit only some). */
const groupsFor = (j: Pick<BoardWaiting, 'jobType' | 'siteType'>): SlotGroup[] =>
  board.value?.slotGroups.filter((g) => g.jobTypes.includes(j.jobType) && (!j.siteType || g.siteTypes.includes(j.siteType))) ?? []
/**
 * Every slot group that suits the picked job, shown at once (3 Dec 2026, "show both available time options"): the
 * category the salesperson picked first, then the type's default, then the rest.
 */
const pickedGroups = computed<SlotGroup[]>(() => {
  const j = picked.value
  if (!j) return []
  const rank = (g: SlotGroup) => (g.code === j.categoryCode ? 0 : g.defaultFor.includes(j.jobType) ? 1 : 2)
  return [...groupsFor(j)].sort((a, b) => rank(a) - rank(b))
})
const LANE_TONE = [
  'border-mod-line bg-mod-light text-mod-accent hover:bg-mod-chip-bg',
  'border-chip-pending-text/50 bg-chip-pending-bg text-chip-pending-text hover:brightness-95',
  'border-chip-partial-text/50 bg-chip-partial-bg text-chip-partial-text hover:brightness-95',
  'border-chip-done-text/50 bg-chip-done-bg text-chip-done-text hover:brightness-95',
]
const laneTone = (i: number) => LANE_TONE[i % LANE_TONE.length]!
const past = computed(() => Boolean(board.value && board.value.date < board.value.today))
const shownPeople = computed(() => board.value?.people.filter((p) => !filter('fperson') || p.id === filter('fperson')) ?? [])
const states = computed(() => [...new Set([...(board.value?.notBooked ?? []), ...(board.value?.people.flatMap((p) => p.jobs) ?? [])].map((j) => j.state).filter((s): s is string => Boolean(s)))].sort())
const salesGroups = computed(() => board.value?.salesGroups ?? [])

// ── Jobs waiting: new ones and postponed ones, each list with its own search and sort ──────────────────────────
type WaitTab = 'pending' | 'postponed'
const waitTab = computed<WaitTab>(() => (route.query.wait === 'postponed' ? 'postponed' : 'pending'))
const waitSearch = ref<Record<WaitTab, string>>({ pending: '', postponed: '' })
type Sort = 'so-old' | 'so-new' | 'asked-old' | 'asked-new'
const SORTS: { key: Sort; label: string }[] = [
  { key: 'so-old', label: 'Sales order date · oldest first' },
  { key: 'so-new', label: 'Sales order date · newest first' },
  { key: 'asked-old', label: 'Requested date · soonest first' },
  { key: 'asked-new', label: 'Requested date · latest first' },
]
const sort = computed<Sort>(() => (SORTS.some((s) => s.key === route.query.sort) ? (route.query.sort as Sort) : 'so-old'))
const keyOf = (j: BoardWaiting, s: Sort) => (s.startsWith('so') ? (j.salesOrderDate ?? '') : (j.preferredDate ?? '9999-12-31'))
function sorted(list: BoardWaiting[]): BoardWaiting[] {
  const s = sort.value
  const dir = s.endsWith('new') ? -1 : 1
  return [...list].sort((a, b) => dir * keyOf(a, s).localeCompare(keyOf(b, s)) || a.docNo.localeCompare(b.docNo))
}
const waiting = computed(() => {
  const all = board.value?.notBooked.filter(fits) ?? []
  const of = (tab: WaitTab) => all.filter((j) => (tab === 'postponed') === Boolean(j.postponed))
  const searched = (tab: WaitTab) => {
    const words = waitSearch.value[tab].toLowerCase().split(/\s+/).filter(Boolean)
    return sorted(of(tab).filter((j) => words.every((w) => (j.findText ?? '').includes(w))))
  }
  return { pending: searched('pending'), postponed: searched('postponed'), counts: { pending: of('pending').length, postponed: of('postponed').length } }
})
const shownWaiting = computed(() => waiting.value[waitTab.value])
// Twenty at a time (9 Dec 2026: over a thousand jobs brought over from an old system made a list nobody could scroll).
const WAIT_PAGE = 20
const waitPage = ref(0)
const waitPages = computed(() => Math.max(1, Math.ceil(shownWaiting.value.length / WAIT_PAGE)))
const pagedWaiting = computed(() => shownWaiting.value.slice(waitPage.value * WAIT_PAGE, (waitPage.value + 1) * WAIT_PAGE))
const waitRange = computed(() => {
  const n = shownWaiting.value.length
  return n ? `${(waitPage.value * WAIT_PAGE + 1).toLocaleString()}–${Math.min(n, (waitPage.value + 1) * WAIT_PAGE).toLocaleString()} of ${n.toLocaleString()}` : ''
})
watch([waitTab, sort, () => waitSearch.value[waitTab.value], () => board.value], () => (waitPage.value = 0))
const SITE_TAG: Record<string, string> = { LANDED: 'LANDED', CONDO: 'CONDO', COMMERCIAL: 'SHOP' }

// ── The time grid ────────────────────────────────────────────────────────────
const dayStart = computed(() => Math.min(540, ...(board.value?.slotGroups.map((g) => g.firstStart) ?? [])))
const dayEnd = computed(() => Math.max(1080, ...(board.value?.slotGroups.map((g) => g.lastEnd) ?? [])))
const hours = computed(() => {
  const out: number[] = []
  for (let m = dayStart.value; m < dayEnd.value; m += 60) out.push(m)
  return out
})
const pct = (m: number) => ((m - dayStart.value) / (dayEnd.value - dayStart.value)) * 100
const hourLabel = (m: number) => {
  const h = Math.floor(m / 60)
  return `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'AM' : 'PM'}`
}
const NOON = 720
/** A slot suits the time of day asked for when it starts on that side of 12 noon; nothing asked suits every slot. */
const suitsPeriod = (start: number) => !picked.value?.preferredPeriod || (start < NOON ? 'MORNING' : 'AFTERNOON') === picked.value.preferredPeriod

/** Why a person cannot take the picked job, or null: the job type they take, then the kind of site they go to. */
function notSuited(p: Person): string | null {
  const j = picked.value
  if (!j) return null
  if (!p.jobTypes.includes(j.jobType)) return `does not take ${j.typeLabel.toLowerCase()} jobs`
  if (j.siteType && !p.siteTypes.includes(j.siteType)) return `does not go to ${j.siteTypeLabel?.toLowerCase()} sites`
  // Technician group (7 Dec 2026): only the order's group books the job.
  if (j.technicianGroup && p.technicianGroup !== j.technicianGroup) return `is not in ${j.technicianGroup}`
  return null
}
/** Free slots of every suiting group for a person: none that overlap their other jobs, extensions included. */
function freeSlots(personId: string) {
  const p = board.value?.people.find((x) => x.id === personId)
  if (!p || !picked.value || past.value || notSuited(p)) return []
  const others = p.jobs.filter((j) => j.id !== picked.value!.id)
  const lanes = pickedGroups.value.length
  return pickedGroups.value.flatMap((g, lane) =>
    g.slots.filter((s) => !others.some((o) => s.start < o.busyEnd && o.start < s.end)).map((s) => ({ ...s, group: g, lane, lanes })),
  )
}
const hidden = computed(() => (picked.value ? (board.value?.people.filter((p) => notSuited(p)) ?? []) : []))

/** Who has jobs of past days not finished (visit not recorded, or the delivery order not signed): open to list them. */
const openUnfinished = ref<string | null>(null)

function bookSlot(personId: string, slot: { start: number; end: number; label: string; group: SlotGroup }) {
  const j = picked.value
  const p = board.value?.people.find((x) => x.id === personId)
  if (!j || !p) return
  const g = slot.group
  const offPeriod = suitsPeriod(slot.start) ? '' : ` The customer asked for the ${j.preferredPeriodLabel?.toLowerCase()}.`
  confirm.require({
    header: `${j.moving ? 'Move' : 'Book'} ${j.docNo}?`,
    message: `${j.typeLabel} for ${j.customerName}: ${p.name}, ${board.value!.dateText}, ${slot.label} (${g.name}).${offPeriod}${j.missingText ? ` ${j.missingText}` : ''}`,
    acceptLabel: j.moving ? 'Move' : 'Book',
    rejectLabel: 'Cancel',
    accept: async () => {
      busy.value = true
      try {
        const latest = await serviceJobsApi.get(j.id)
        const booked = await serviceJobsApi.book(j.id, { version: latest.version, personId, date: board.value!.date, slotGroupCode: g.code, start: slot.start })
        toast.add({ severity: 'success', summary: `${j.docNo} ${j.moving ? 'moved' : 'booked'}`, detail: `${p.name}, ${board.value!.dateText}, ${slot.label}`, life: 3500 })
        const short = booked.stock.confirms ? booked.stock.items.filter((i) => i.short) : []
        if (short.length) toast.add({ severity: 'warn', summary: `${j.docNo}: stock is short`, detail: `${short.map((i) => `${i.itemCode}: ${Number(i.free)} free, ${Number(i.needed)} needed`).join('; ')}. It is booked all the same.`, life: 6000 })
        picked.value = null
        if (route.query.job) await router.replace({ query: { ...route.query, job: undefined } })
        await load()
      } catch {
        await load()
      } finally {
        busy.value = false
      }
    },
  })
}

// ── Kanban ─────────────────────────────────────────────────────────────────────
const STAGE_COLUMNS = [
  { key: 'NOT_BOOKED', label: 'Not booked' },
  { key: 'POSTPONED', label: 'Postponed' },
  { key: 'BOOKED', label: 'Booked' },
  { key: 'DONE', label: 'Done' },
  { key: 'CLOSED', label: 'Closed' },
] as const
type KanbanCard = { id: string; docNo: string; jobType: JobType; typeLabel: string; customerName: string; salesOrderNo: string | null; text: string; siteTypeLabel: string | null; personId: string | null; job?: BoardJob }
const dayJobs = computed(() => (board.value?.people ?? []).flatMap((p) => p.jobs.filter(fits).map((j) => ({ j, personId: p.id }))))
const stageCards = computed(() => {
  const waitCard = (j: BoardWaiting): KanbanCard => ({ id: j.id, docNo: j.docNo, jobType: j.jobType, typeLabel: j.typeLabel, customerName: j.customerName, salesOrderNo: j.salesOrderNo, text: j.whenText, siteTypeLabel: j.siteTypeLabel, personId: null })
  const dayCard = ({ j, personId }: { j: BoardJob; personId: string }): KanbanCard => ({
    id: j.id, docNo: j.docNo, jobType: j.jobType, typeLabel: j.typeLabel, customerName: j.customerName, salesOrderNo: j.salesOrderNo ?? null,
    text: `${j.slotText} · ${board.value?.people.find((p) => p.id === personId)?.name ?? ''}`, siteTypeLabel: j.siteTypeLabel, personId, job: j,
  })
  const all = board.value?.notBooked.filter(fits) ?? []
  return {
    NOT_BOOKED: sorted(all.filter((j) => !j.postponed)).map(waitCard),
    POSTPONED: sorted(all.filter((j) => j.postponed)).map(waitCard),
    BOOKED: dayJobs.value.filter((x) => x.j.stage === 'BOOKED' || x.j.stage === 'ACCEPTED').map(dayCard),
    DONE: dayJobs.value.filter((x) => x.j.stage === 'DONE' || x.j.stage === 'CHECKED').map(dayCard),
    CLOSED: dayJobs.value.filter((x) => x.j.stage === 'CLOSED').map(dayCard),
  } as Record<(typeof STAGE_COLUMNS)[number]['key'], KanbanCard[]>
})
/** Drag a booked job to another person: same day, same time, same slot group; the server checks they are free and suit it. */
const dragging = ref<{ job: BoardJob; from: string } | null>(null)
const dropOn = ref<string | null>(null)
function drop(personId: string) {
  const d = dragging.value
  dragging.value = null
  dropOn.value = null
  if (!d || d.from === personId || !board.value) return
  const p = board.value.people.find((x) => x.id === personId)
  const j = d.job
  if (!p || !j.slotGroupCode) return
  if (past.value) return toast.add({ severity: 'warn', summary: 'A day that has passed', detail: 'Nothing can be booked on it.', life: 3500 })
  if (!p.jobTypes.includes(j.jobType)) return toast.add({ severity: 'warn', summary: `${p.name} does not take ${j.typeLabel.toLowerCase()} jobs`, life: 3500 })
  confirm.require({
    header: `Give ${j.docNo} to ${p.name}?`,
    message: `${j.typeLabel} for ${j.customerName}, ${board.value.dateText}, ${j.slotText}: same day and time.`,
    acceptLabel: 'Move',
    rejectLabel: 'Cancel',
    accept: async () => {
      busy.value = true
      try {
        const latest = await serviceJobsApi.get(j.id)
        await serviceJobsApi.book(j.id, { version: latest.version, personId, date: board.value!.date, slotGroupCode: j.slotGroupCode!, start: j.start })
        toast.add({ severity: 'success', summary: `${j.docNo} moved`, detail: `${p.name}, ${j.slotText}`, life: 3500 })
      } finally {
        busy.value = false
        await load()
      }
    },
  })
}

// ── Week and month ───────────────────────────────────────────────────────────
const rangeJobs = computed(() => (range.value?.jobs ?? []).filter(fits).filter((j) => !filter('fperson') || j.personId === filter('fperson')))
const jobsOn = (day: string, personId?: string) => rangeJobs.value.filter((j) => j.date === day && (personId === undefined || j.personId === personId))
const rangePeople = computed(() => (range.value?.people ?? []).filter((p) => !filter('fperson') || p.id === filter('fperson')))
const openDay = (day: string) => setQuery({ date: day, view: undefined })
</script>

<template>
  <section class="erp-card flex grow flex-col gap-4 px-6 py-[18px]">
    <PageHeader title="Planning Board" subtitle="Pick a job, a person and a free slot. Two jobs for one person can never overlap.">
      <template #actions>
        <RouterLink v-if="can('service.job.edit')" to="/service/jobs/new" class="erp-btn erp-btn-add"><Plus :size="14" :stroke-width="2.5" aria-hidden="true" />New job</RouterLink>
      </template>
    </PageHeader>

    <div v-if="board" data-tour="svc:day" class="flex flex-wrap items-center gap-2">
      <div class="flex overflow-hidden rounded-lg border border-erp-border" role="tablist" aria-label="View">
        <button
          v-for="v in VIEWS"
          :key="v.key"
          type="button"
          role="tab"
          :aria-selected="view === v.key"
          class="border-0 px-3 py-1.5 text-[13px] font-semibold"
          :class="view === v.key ? 'bg-mod-primary text-white' : 'bg-erp-card text-erp-text hover:bg-erp-head'"
          @click="setQuery({ view: v.key === 'day' ? undefined : v.key })"
        >
          {{ v.label }}
        </button>
      </div>
      <div v-if="view === 'kanban'" class="flex overflow-hidden rounded-lg border border-erp-border text-xs">
        <button type="button" class="border-0 px-2.5 py-1.5 font-semibold" :class="kanbanBy === 'stage' ? 'bg-mod-light text-mod-accent' : 'bg-erp-card'" @click="setQuery({ kby: undefined })">By stage</button>
        <button type="button" class="border-0 px-2.5 py-1.5 font-semibold" :class="kanbanBy === 'person' ? 'bg-mod-light text-mod-accent' : 'bg-erp-card'" @click="setQuery({ kby: 'person' })">By person</button>
      </div>
      <span class="mx-1 h-6 w-px bg-erp-border" aria-hidden="true" />
      <button type="button" class="erp-btn erp-btn-secondary h-9 w-9 justify-center px-0" :aria-label="view === 'week' ? 'Week before' : view === 'month' ? 'Month before' : 'Day before'" @click="shift(-1)"><ChevronLeft :size="16" /></button>
      <span class="min-w-[170px] text-center text-[15px] font-bold">{{ headline }}</span>
      <button type="button" class="erp-btn erp-btn-secondary h-9 w-9 justify-center px-0" :aria-label="view === 'week' ? 'Next week' : view === 'month' ? 'Next month' : 'Next day'" @click="shift(1)"><ChevronRight :size="16" /></button>
      <DatePicker
        :model-value="isoToDate(current)"
        date-format="d M yy"
        show-icon
        icon-display="input"
        class="erp-date w-[150px]"
        aria-label="Pick a day"
        @update:model-value="goTo(dateToIso($event))"
      />
      <button v-if="current !== board.today" type="button" class="erp-btn erp-btn-secondary" @click="goTo(board.today)">Today</button>
      <span v-if="past && view === 'day'" class="text-xs text-erp-muted">A day that has passed: nothing can be booked on it.</span>
    </div>

    <div v-if="board && salesGroups.length" class="flex flex-wrap items-center gap-1.5" role="group" aria-label="Salesman group">
      <button
        v-for="g in ['', ...salesGroups, NO_GROUP]"
        :key="g || 'all'"
        type="button"
        class="rounded-full border px-3 py-1 text-xs font-bold"
        :class="filter('fgroup') === g ? 'border-mod-primary bg-mod-primary text-white' : 'border-erp-border bg-erp-card text-erp-text hover:border-mod-line'"
        @click="setFilter('fgroup', g)"
      >
        {{ g === '' ? 'ALL' : g === NO_GROUP ? 'No group' : g }}
      </button>
      <span class="ml-1 text-xs text-erp-muted">Salesman group</span>
    </div>

    <div v-if="board" data-tour="svc:filters" class="grid grid-cols-[minmax(0,1.6fr)_repeat(5,minmax(0,1fr))_auto_auto] items-center gap-2">
      <input v-model="searchText" class="erp-input" placeholder="Search scheduled customers: job, order, phone, area or postcode" aria-label="Search jobs" />
      <select class="erp-input" aria-label="Filter by job type" :value="filter('ftype')" @change="setFilter('ftype', ($event.target as HTMLSelectElement).value)">
        <option value="">All job types</option>
        <option value="INSTALLATION">Installation</option>
        <option value="SERVICE">Service</option>
        <option value="WARRANTY">Warranty</option>
        <option value="REPAIR">Repair</option>
      </select>
      <select class="erp-input" aria-label="Filter by person" :value="filter('fperson')" @change="setFilter('fperson', ($event.target as HTMLSelectElement).value)">
        <option value="">Everyone</option>
        <option v-for="p in board.people" :key="p.id" :value="p.id">{{ p.name }}</option>
      </select>
      <select class="erp-input" aria-label="Filter by category" :value="filter('fcat')" @change="setFilter('fcat', ($event.target as HTMLSelectElement).value)">
        <option value="">All categories</option>
        <option v-for="g in board.slotGroups" :key="g.code" :value="g.code">{{ g.name }}</option>
      </select>
      <select class="erp-input" aria-label="Filter by site" :value="filter('fsite')" @change="setFilter('fsite', ($event.target as HTMLSelectElement).value)">
        <option value="">All sites</option>
        <option value="LANDED">Landed house</option>
        <option value="CONDO">Condo / apartment</option>
        <option value="COMMERCIAL">Shop / office</option>
      </select>
      <select class="erp-input" aria-label="Filter by state" :value="filter('fstate')" @change="setFilter('fstate', ($event.target as HTMLSelectElement).value)">
        <option value="">All states</option>
        <option v-for="s in states" :key="s" :value="s">{{ s }}</option>
      </select>
      <label class="flex items-center gap-1.5 text-[13px] whitespace-nowrap">
        <input type="checkbox" :checked="filter('fattn') === '1'" @change="setFilter('fattn', ($event.target as HTMLInputElement).checked ? '1' : '')" />
        Needs attention
      </label>
      <button type="button" class="erp-btn erp-btn-secondary" :disabled="!anyFilter" @click="clearFilters">Clear</button>
    </div>

    <div v-if="loading && !board" class="py-10 text-center text-[13px] text-erp-muted">Loading…</div>

    <!-- ── Day: jobs waiting on the left, the people's day on the right ── -->
    <div v-else-if="board && view === 'day'" class="grid items-start gap-4 grid-cols-[300px_minmax(0,1fr)]">
      <aside data-tour="svc:not-booked" class="flex flex-col gap-2">
        <div class="grid grid-cols-2 gap-1" role="tablist" aria-label="Jobs waiting">
          <button
            type="button"
            role="tab"
            :aria-selected="waitTab === 'pending'"
            class="rounded-lg border px-2 py-1.5 text-left text-xs font-bold"
            :class="waitTab === 'pending' ? 'border-chip-done-text/40 bg-chip-done-bg text-chip-done-text' : 'border-erp-border bg-erp-card'"
            @click="setQuery({ wait: undefined })"
          >
            Pending arrangement ({{ waiting.counts.pending }})
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="waitTab === 'postponed'"
            class="rounded-lg border px-2 py-1.5 text-left text-xs font-bold"
            :class="waitTab === 'postponed' ? 'border-chip-cancelled-text/40 bg-chip-cancelled-bg text-chip-cancelled-text' : 'border-erp-border bg-erp-card'"
            @click="setQuery({ wait: 'postponed' })"
          >
            Postponed · to reschedule ({{ waiting.counts.postponed }})
          </button>
        </div>
        <select class="erp-input h-8 text-xs" aria-label="Sort the jobs waiting" :value="sort" @change="setQuery({ sort: ($event.target as HTMLSelectElement).value === 'so-old' ? undefined : ($event.target as HTMLSelectElement).value })">
          <option v-for="s in SORTS" :key="s.key" :value="s.key">{{ s.label }}</option>
        </select>
        <input v-model="waitSearch[waitTab]" class="erp-input h-8 text-xs" :placeholder="waitTab === 'pending' ? 'Search ready to install' : 'Search needs rescheduling'" :aria-label="waitTab === 'pending' ? 'Search jobs ready to install' : 'Search jobs to reschedule'" />
        <p v-if="!shownWaiting.length && !picked?.moving" class="m-0 text-xs text-erp-muted">{{ waiting.counts[waitTab] ? 'None match.' : waitTab === 'pending' ? 'Everything is booked.' : 'Nothing postponed.' }}</p>
        <div v-if="picked?.moving" class="rounded-lg border-2 border-mod-primary bg-mod-light px-3 py-2 text-[13px]">
          <div class="font-semibold">Moving {{ picked.docNo }} · {{ picked.typeLabel }}</div>
          <div class="text-xs text-erp-muted">{{ picked.customerName }} · now with {{ picked.bookedPerson }}</div>
        </div>
        <div v-if="waitPages > 1" class="flex items-center justify-between text-xs text-erp-muted" aria-label="Pages of jobs waiting">
          <span>{{ waitRange }}</span>
          <span class="flex items-center gap-1">
            <button type="button" class="erp-btn-secondary h-7 w-7 justify-center px-0" :disabled="waitPage === 0" aria-label="Previous jobs" @click="waitPage--">‹</button>
            <span>{{ waitPage + 1 }} / {{ waitPages }}</span>
            <button type="button" class="erp-btn-secondary h-7 w-7 justify-center px-0" :disabled="waitPage >= waitPages - 1" aria-label="Next jobs" @click="waitPage++">›</button>
          </span>
        </div>
        <button
          v-for="j in pagedWaiting"
          :key="j.id"
          type="button"
          class="flex flex-col gap-0.5 rounded-lg border px-3 py-2 text-left text-[13px] transition-colors"
          :class="picked?.id === j.id ? 'border-2 border-mod-primary bg-mod-light' : 'border-erp-border bg-erp-card hover:border-mod-line'"
          @click="pick(j)"
        >
          <span class="flex items-center gap-1.5 font-bold">
            <span class="h-2 w-2 shrink-0 rounded-full" :class="TYPE_DOT[j.jobType]" aria-hidden="true" />{{ j.salesOrderNo ?? j.docNo }}
            <span v-if="j.asksForThisDay" class="text-attention" title="The customer asks for this day">★</span>
            <span v-if="j.siteType" class="ml-auto rounded bg-chip-released-bg px-1.5 text-[10px] font-bold text-chip-released-text">{{ SITE_TAG[j.siteType] }}</span>
          </span>
          <span class="w-fit rounded bg-chip-pending-bg px-1 text-xs font-semibold text-chip-pending-text">{{ j.customerName }}</span>
          <span v-if="j.agentName" class="text-xs">Salesman: {{ j.agentName }}<template v-if="j.salesGroup"> · {{ j.salesGroup }}</template></span>
          <template v-if="j.postponed">
            <span class="text-xs">Postponed {{ j.postponed.on ? formatDate(j.postponed.on) : '' }}<template v-if="j.postponed.count > 1"> · {{ j.postponed.count }} times</template></span>
            <span v-if="j.postponed.reason" class="text-xs">Reason: {{ j.postponed.reason }}</span>
            <span v-if="j.preferredDate" class="text-xs text-erp-muted">Now asks for {{ formatDate(j.preferredDate) }}<template v-if="j.preferredPeriodLabel"> · {{ j.preferredPeriodLabel.toUpperCase() }}</template></span>
          </template>
          <span v-else class="text-xs">
            Requested: {{ j.preferredDate ? formatDate(j.preferredDate) : j.whenText.toLowerCase() === '—' ? 'no date asked' : j.whenText }}<template v-if="j.preferredPeriodLabel"> · <strong>{{ j.preferredPeriodLabel.toUpperCase() }}</strong></template>
          </span>
          <span v-if="j.technicianGroup" class="text-xs font-semibold">Group: {{ j.technicianGroup }}</span>
          <span v-if="j.goods" class="truncate text-xs text-erp-muted" :title="j.goods">Item: {{ j.goods }}</span>
          <span class="flex items-center gap-1.5 text-[11px] text-erp-muted">
            {{ j.docNo }} · {{ j.typeLabel }}
            <span v-if="j.overdue" class="ml-auto rounded bg-chip-cancelled-bg px-1.5 text-chip-cancelled-text" :title="`Overdue since ${j.overdueSinceText}`">Overdue</span>
            <span v-else-if="j.missingText" class="ml-auto rounded bg-chip-pending-bg px-1.5 text-chip-pending-text" :title="j.missingText">Details missing</span>
          </span>
        </button>

        <div v-if="picked" data-tour="svc:pick" class="mt-2 flex flex-col gap-2 rounded-lg border border-erp-border bg-erp-head px-3 py-3 text-[13px]">
          <span class="font-semibold">Free slots shown for {{ picked.salesOrderNo ?? picked.docNo }}</span>
          <div class="flex flex-wrap gap-1.5">
            <span v-for="(g, i) in pickedGroups" :key="g.code" class="rounded-md border-2 border-dashed px-2 py-0.5 text-xs font-semibold" :class="laneTone(i)">{{ g.name }} · {{ g.slotMinutes / 60 }} h</span>
          </div>
          <p v-if="!pickedGroups.length" class="m-0 text-xs text-note-error-text">
            No slot group is for {{ picked.typeLabel.toLowerCase() }} jobs{{ picked.siteTypeLabel ? ` at ${picked.siteTypeLabel.toLowerCase()} sites` : '' }}. Add one in Slots and Stages.
          </p>
          <p v-if="picked.preferredPeriodLabel" class="m-0 text-xs text-erp-muted">The customer asked for the {{ picked.preferredPeriodLabel.toLowerCase() }}: other slots are faded, and can still be booked.</p>
          <p v-if="picked.missingText" data-tour="svc:missing" class="m-0 rounded-md border border-note-warn-border bg-note-warn-bg px-2 py-1.5 text-xs text-note-warn-text">
            {{ picked.missingText }} You can still book; fill them in on
            <RouterLink :to="`/service/jobs/${picked.id}`" class="erp-link font-semibold">{{ picked.docNo }}</RouterLink>.
          </p>
          <p v-else class="m-0 text-xs text-erp-muted">Click a free slot on the right to {{ picked.moving ? 'move' : 'book' }} {{ picked.docNo }}.</p>
          <button type="button" class="erp-btn erp-btn-secondary" @click="pick(null)">Cancel</button>
        </div>
      </aside>

      <div data-tour="svc:people" class="flex min-w-0 flex-col gap-2">
        <p v-if="!board.people.length" class="m-0 rounded-lg border border-dashed border-erp-border px-4 py-6 text-center text-[13px] text-erp-muted">
          Nobody to book yet. Add your installers and technicians in <RouterLink to="/service/settings" class="erp-link">Slots and Stages</RouterLink>.
        </p>
        <template v-else>
          <div class="grid grid-cols-[180px_minmax(0,1fr)] text-[11px] font-semibold text-erp-muted">
            <span />
            <div class="relative h-4">
              <span v-for="h in hours" :key="h" class="absolute -translate-x-1/2" :style="{ left: `${pct(h)}%` }">{{ hourLabel(h) }}</span>
            </div>
          </div>
          <div
            v-for="p in shownPeople"
            :key="p.id"
            class="grid grid-cols-[180px_minmax(0,1fr)] items-stretch rounded-lg border border-erp-border"
            :class="{ 'opacity-40': Boolean(notSuited(p)) }"
          >
            <div class="flex flex-col justify-center border-r border-erp-border px-3 py-2">
              <span class="text-[13px] font-semibold">{{ p.name }}</span>
              <span class="text-xs text-erp-muted">{{ p.roleLabel }} · {{ p.jobs.length }} job{{ p.jobs.length === 1 ? '' : 's' }}</span>
              <button
                v-if="p.unfinished.length"
                type="button"
                data-tour="svc:unfinished"
                class="mt-0.5 flex w-fit items-center gap-0.5 border-0 bg-transparent p-0 text-left text-xs font-semibold text-chip-cancelled-text"
                :aria-expanded="openUnfinished === p.id"
                @click="openUnfinished = openUnfinished === p.id ? null : p.id"
              >
                Jobs not yet updated ({{ p.unfinished.length }})<ChevronDown :size="12" aria-hidden="true" />
              </button>
              <template v-if="openUnfinished === p.id">
                <RouterLink v-for="u in p.unfinished" :key="u.id" :to="`/service/jobs/${u.id}`" class="pl-1 text-xs font-semibold text-chip-cancelled-text underline" :title="`${u.docNo}: ${u.why}`">{{ u.salesOrderNo ?? u.docNo }}</RouterLink>
              </template>
            </div>
            <div class="relative h-[84px]">
              <span v-for="h in hours" :key="h" class="absolute top-0 bottom-0 border-l border-erp-row" :style="{ left: `${pct(h)}%` }" aria-hidden="true" />
              <RouterLink
                v-for="j in p.jobs"
                :key="j.id"
                :to="`/service/jobs/${j.id}`"
                class="absolute top-1.5 bottom-1.5 flex flex-col justify-center overflow-hidden rounded-md border text-[11px] leading-tight"
                :class="[TYPE_BLOCK[j.jobType], picked?.id === j.id ? 'ring-2 ring-mod-primary' : j.overdue ? 'ring-2 ring-chip-cancelled-text' : '', j.busyEnd - j.start <= 60 ? 'px-1' : 'px-2', anyFilter && !fits(j) ? 'opacity-25' : '']"
                :style="{ left: `${pct(j.start)}%`, width: `${pct(j.busyEnd) - pct(j.start)}%` }"
                :title="[`${j.docNo} · ${j.typeLabel} · ${j.customerName} · ${j.slotText} · ${j.stageLabel}`, j.salesOrderNo, j.siteAddress, j.extendedText, j.overdue ? `Overdue since ${j.overdueSinceText}` : null, j.atRisk ? `At risk: ${j.atRiskNote}` : null].filter(Boolean).join(' · ')"
              >
                <span
                  v-if="j.busyEnd > j.end"
                  class="absolute top-0 right-0 bottom-0 border-l border-dashed border-current opacity-15 bg-current"
                  :style="{ width: `${((j.busyEnd - j.end) / (j.busyEnd - j.start)) * 100}%` }"
                  aria-hidden="true"
                />
                <span class="flex items-center gap-1 truncate font-bold">{{ j.slotText }}<span v-if="j.siteType" class="rounded bg-white/70 px-1 text-[9px]">{{ SITE_TAG[j.siteType] }}</span></span>
                <span class="truncate font-semibold">{{ j.customerName }}</span>
                <span v-if="j.siteAddress" class="truncate opacity-75">{{ j.siteAddress }}</span>
                <span class="truncate" :class="j.overdue || j.atRisk ? 'font-semibold text-chip-cancelled-text' : 'font-semibold'">{{ j.overdue ? 'Overdue' : j.atRisk ? 'At risk: stock' : (j.salesOrderNo ?? j.docNo) }}</span>
              </RouterLink>
              <span
                v-if="board.nowMinutes !== null && board.nowMinutes > dayStart && board.nowMinutes < dayEnd"
                class="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-chip-cancelled-text/60"
                :style="{ left: `${pct(board.nowMinutes)}%` }"
                aria-hidden="true"
              />
              <button
                v-for="s in freeSlots(p.id)"
                :key="`${s.group.code}-${s.start}`"
                type="button"
                class="absolute rounded-md border-2 border-dashed text-[11px] font-semibold"
                :class="[laneTone(s.lane), suitsPeriod(s.start) ? '' : 'opacity-40']"
                :style="{ left: `${pct(s.start)}%`, width: `${pct(s.end) - pct(s.start)}%`, top: `${4 + (76 / s.lanes) * s.lane}px`, height: `${76 / s.lanes - 2}px` }"
                :disabled="busy"
                :title="suitsPeriod(s.start) ? `${s.group.name}` : `${s.group.name} · the customer asked for the ${picked?.preferredPeriodLabel?.toLowerCase()}`"
                :aria-label="`Book ${p.name}, ${s.label}, ${s.group.name}`"
                @click="bookSlot(p.id, s)"
              >
                Free · {{ s.label }}
              </button>
            </div>
          </div>
          <p v-if="hidden.length" class="m-0 text-xs text-erp-muted">
            Greyed out for {{ picked?.docNo }}: {{ hidden.map((p) => `${p.name} ${notSuited(p)}`).join('; ') }}.
          </p>
          <!-- Technician group (7 Dec 2026): nobody of the job's group suits it, so the office changes the group on the job -->
          <NoticeBanner v-if="picked?.technicianGroup && board && board.people.length && hidden.length === board.people.length" kind="warning">
            Nobody in {{ picked.technicianGroup }} suits {{ picked.docNo }}.
            <RouterLink :to="`/service/jobs/${picked.id}`" class="erp-link font-semibold">Change its technician group</RouterLink> while it is not booked.
          </NoticeBanner>
          <div class="flex flex-wrap gap-4 pt-1 text-xs text-erp-muted">
            <span v-for="t in (['INSTALLATION', 'SERVICE', 'WARRANTY', 'REPAIR'] as JobType[])" :key="t" class="flex items-center gap-1.5">
              <span class="h-2.5 w-2.5 rounded-full" :class="TYPE_DOT[t]" aria-hidden="true" />{{ t.charAt(0) + t.slice(1).toLowerCase() }}
            </span>
            <span class="flex items-center gap-1.5"><span class="h-2.5 w-4 rounded-sm border-2 border-dashed border-mod-line bg-mod-light" aria-hidden="true" />Free slot</span>
            <span class="flex items-center gap-1.5"><span class="h-2.5 w-4 rounded-sm ring-2 ring-chip-cancelled-text" aria-hidden="true" />Overdue</span>
            <span v-if="board.nowMinutes !== null" class="flex items-center gap-1.5"><span class="h-3 w-0.5 bg-chip-cancelled-text/60" aria-hidden="true" />Now</span>
            <span v-if="board.date !== board.today">Showing {{ formatDate(board.date) }}</span>
          </div>
        </template>
      </div>
    </div>

    <!-- ── Week: a row per person, a column per day ── -->
    <div v-else-if="board && view === 'week'" class="overflow-x-auto">
      <p v-if="loading" class="m-0 text-xs text-erp-muted">Loading…</p>
      <table class="erp-table min-w-[900px] table-fixed">
        <thead>
          <tr>
            <th class="w-[150px]">Person</th>
            <th v-for="d in weekDays" :key="d" :class="{ 'bg-mod-light': d === board.today }">
              <button type="button" class="border-0 bg-transparent p-0 font-semibold text-erp-text hover:text-mod-accent" :title="`Open ${formatDate(d)}`" @click="openDay(d)">{{ dayShort(d) }}</button>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="p in rangePeople" :key="p.id">
            <td class="font-semibold">{{ p.name }}</td>
            <td v-for="d in weekDays" :key="d" class="align-top" :class="{ 'bg-mod-light/40': d === board.today }">
              <div class="flex flex-col gap-1">
                <RouterLink
                  v-for="j in jobsOn(d, p.id)"
                  :key="j.id"
                  :to="`/service/jobs/${j.id}`"
                  class="rounded border px-1.5 py-0.5 text-[11px] leading-tight no-underline"
                  :class="[TYPE_BLOCK[j.jobType], j.overdue ? 'ring-2 ring-chip-cancelled-text' : '']"
                  :title="[j.docNo, j.customerName, j.siteAddress, j.stageLabel].filter(Boolean).join(' · ')"
                >
                  <span class="block font-bold">{{ j.slotText }}</span>
                  <span class="block truncate">{{ j.customerName }}</span>
                  <span class="block truncate opacity-75">{{ j.salesOrderNo ?? j.docNo }}</span>
                </RouterLink>
              </div>
            </td>
          </tr>
          <tr v-if="!rangePeople.length"><td :colspan="8" class="text-erp-muted">Nobody to show.</td></tr>
        </tbody>
      </table>
      <p class="mt-2 mb-0 text-xs text-erp-muted">Click a day to open it and book.</p>
    </div>

    <!-- ── Month: a calendar ── -->
    <div v-else-if="board && view === 'month'" class="flex flex-col gap-1">
      <p v-if="loading" class="m-0 text-xs text-erp-muted">Loading…</p>
      <div class="grid grid-cols-7 gap-1 text-center text-xs font-semibold text-erp-muted">
        <span v-for="n in ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']" :key="n">{{ n }}</span>
      </div>
      <div class="grid grid-cols-7 gap-1">
        <button
          v-for="d in monthDays"
          :key="d"
          type="button"
          class="flex min-h-[96px] flex-col gap-0.5 rounded-lg border px-1.5 py-1 text-left"
          :class="[d === board.today ? 'border-mod-primary' : 'border-erp-border', d.slice(0, 7) === current.slice(0, 7) ? 'bg-erp-card' : 'bg-erp-head opacity-60']"
          :title="`Open ${formatDate(d)}`"
          @click="openDay(d)"
        >
          <span class="flex items-center justify-between text-xs font-bold">
            {{ Number(d.slice(8, 10)) }}
            <span v-if="jobsOn(d).length" class="rounded-full bg-mod-light px-1.5 text-[10px] text-mod-accent">{{ jobsOn(d).length }} job{{ jobsOn(d).length === 1 ? '' : 's' }}</span>
          </span>
          <span v-for="j in jobsOn(d).slice(0, 3)" :key="j.id" class="flex items-center gap-1 truncate text-[10px]">
            <span class="h-1.5 w-1.5 shrink-0 rounded-full" :class="TYPE_DOT[j.jobType]" aria-hidden="true" />{{ j.slotText.split(' – ')[0] }} {{ j.customerName }}
          </span>
          <span v-if="jobsOn(d).length > 3" class="text-[10px] text-erp-muted">and {{ jobsOn(d).length - 3 }} more</span>
        </button>
      </div>
    </div>

    <!-- ── Kanban: the day by stage (look only), or by person (drag to give a job to someone else) ── -->
    <div v-else-if="board && view === 'kanban'" class="flex gap-3 overflow-x-auto pb-2">
      <template v-if="kanbanBy === 'stage'">
        <div v-for="c in STAGE_COLUMNS" :key="c.key" class="flex w-[230px] shrink-0 flex-col gap-2 rounded-lg bg-erp-head p-2">
          <span class="text-xs font-bold">{{ c.label }} ({{ stageCards[c.key].length }})</span>
          <RouterLink v-for="k in stageCards[c.key]" :key="k.id" :to="`/service/jobs/${k.id}`" class="flex flex-col gap-0.5 rounded-md border border-erp-border bg-erp-card px-2 py-1.5 text-xs no-underline">
            <span class="flex items-center gap-1.5 font-bold text-erp-text"><span class="h-2 w-2 rounded-full" :class="TYPE_DOT[k.jobType]" aria-hidden="true" />{{ k.salesOrderNo ?? k.docNo }}</span>
            <span class="text-erp-text">{{ k.customerName }}</span>
            <span class="text-erp-muted">{{ k.text }}<template v-if="k.siteTypeLabel"> · {{ k.siteTypeLabel }}</template></span>
          </RouterLink>
        </div>
      </template>
      <template v-else>
        <div
          v-for="p in shownPeople"
          :key="p.id"
          class="flex w-[230px] shrink-0 flex-col gap-2 rounded-lg p-2"
          :class="dropOn === p.id ? 'bg-mod-light ring-2 ring-mod-primary' : 'bg-erp-head'"
          @dragover.prevent="dropOn = p.id"
          @dragleave="dropOn = dropOn === p.id ? null : dropOn"
          @drop.prevent="drop(p.id)"
        >
          <span class="text-xs font-bold">{{ p.name }} ({{ p.jobs.filter(fits).length }})</span>
          <div
            v-for="j in p.jobs.filter(fits)"
            :key="j.id"
            :draggable="j.stage === 'BOOKED' && !busy && can('service.job.book')"
            class="flex flex-col gap-0.5 rounded-md border px-2 py-1.5 text-xs"
            :class="[TYPE_BLOCK[j.jobType], j.stage === 'BOOKED' ? 'cursor-grab' : '']"
            :title="j.stage === 'BOOKED' ? 'Drag to another person to give them this job at the same time' : j.stageLabel"
            @dragstart="dragging = { job: j, from: p.id }"
            @dragend="dragging = null"
          >
            <span class="font-bold">{{ j.slotText }} · {{ j.salesOrderNo ?? j.docNo }}</span>
            <span>{{ j.customerName }}</span>
            <span class="opacity-75">{{ j.stageLabel }}<template v-if="j.siteTypeLabel"> · {{ j.siteTypeLabel }}</template></span>
          </div>
          <span v-if="!p.jobs.filter(fits).length" class="text-xs text-erp-muted">No jobs this day.</span>
        </div>
      </template>
    </div>
  </section>
</template>
