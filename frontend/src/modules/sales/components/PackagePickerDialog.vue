<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import { Gift, Minus, Plus, Search, Sparkles, X } from '@lucide/vue'
import AuthImage from '@/components/erp/AuthImage.vue'
import { formatDate, formatMoney, formatPrice, formatQty } from '@/utils/format'
import { salesLookupsApi } from '../api/sales'
import type { PackageOption } from '../types'

/**
 * Add package (phase 5, F1 part 3): the packages running on the order date, as picture cards under their categories.
 * Since 1 Dec 2026 (a client's slide) five cards to a row with − / + on each, so several packages go on the order
 * with one Add to order; tapping a card shows what it includes, its gift choice and its terms. The order keeps a
 * package as its items priced from it, so Core decides the prices, not the form or the picture.
 */
const props = withDefaults(
  defineProps<{
    /** "SO-0009 · Klinik Sihat Jaya" */
    context: string
    /** The order date; packages running on it are offered. */
    docDate: string
    /** What the package's text is called: Terms, or Description where the company calls it that. */
    termsLabel?: string
  }>(),
  { termsLabel: 'Terms' },
)
const visible = defineModel<boolean>('visible', { default: false })
const emit = defineEmits<{ add: [pick: { pkg: PackageOption; qty: string; giftItemCodes: string[] }] }>()

const ALL = 'All'
const OTHER = 'Other'
const MAX_SETS = 999
const packages = ref<PackageOption[]>([])
const loading = ref(false)
/** The package whose details show under the cards. */
const chosen = ref<string | null>(null)
/** Sets of each package to add, by code; 0 or missing means none. */
const counts = ref<Record<string, number>>({})
/** The free gifts picked for each "customer chooses" package, by code (7 Dec 2026: may be 2 of 4, all different). */
const gifts = ref<Record<string, string[]>>({})
const tab = ref(ALL)
/** Search and sort (8 Dec 2026): a client keeps many packages, so the picker finds one by any word. */
const query = ref('')
type SortKey = 'name' | 'price-up' | 'price-down'
const sort = ref<SortKey>('name')
const SORTS: { key: SortKey; label: string }[] = [
  { key: 'name', label: 'Name A–Z' },
  { key: 'price-up', label: 'Price: low to high' },
  { key: 'price-down', label: 'Price: high to low' },
]

watch(visible, async (open) => {
  if (!open) return
  chosen.value = null
  counts.value = {}
  gifts.value = {}
  tab.value = ALL
  query.value = ''
  loading.value = true
  try {
    packages.value = (await salesLookupsApi.packages(props.docDate || undefined)).items
  } finally {
    loading.value = false
  }
})

/** The categories the running packages are in (Core › Reference lists); packages without one go under Other. */
const categories = computed(() => {
  const named = [...new Set(packages.value.map((p) => p.category).filter((c): c is string => Boolean(c)))].sort()
  return named.length && packages.value.some((p) => !p.category) ? [...named, OTHER] : named
})
/** Every word typed must be found in the package's code, name, category, items or gifts. */
const words = computed(() => query.value.trim().toLowerCase().split(/\s+/).filter(Boolean))
const haystack = (p: PackageOption) =>
  [p.code, p.name, p.category ?? '', ...p.items.flatMap((i) => [i.itemCode, i.itemName]), ...p.gifts.flatMap((g) => [g.itemCode, g.itemName])].join(' ').toLowerCase()
const found = computed(() => (words.value.length ? packages.value.filter((p) => words.value.every((w) => haystack(p).includes(w))) : packages.value))
const inTab = (p: PackageOption, t: string) => t === ALL || (p.category ?? OTHER) === t
const tabCount = (t: string) => found.value.filter((p) => inTab(p, t)).length
const shown = computed(() => {
  const list = found.value.filter((p) => inTab(p, tab.value))
  const byName = (a: PackageOption, b: PackageOption) => a.name.localeCompare(b.name)
  if (sort.value === 'price-up') return [...list].sort((a, b) => Number(a.price) - Number(b.price) || byName(a, b))
  if (sort.value === 'price-down') return [...list].sort((a, b) => Number(b.price) - Number(a.price) || byName(a, b))
  return [...list].sort(byName)
})
/** Two letters for a package without a picture: "One Care Black" → "OC". */
const initials = (p: PackageOption) => p.name.split(/[\s&+-]+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || p.code.slice(0, 2)

const pkg = computed(() => packages.value.find((p) => p.code === chosen.value) ?? null)
const count = (p: PackageOption) => counts.value[p.code] ?? 0
const needsGift = (p: PackageOption) => p.giftRule === 'CHOOSE_ONE'
const toChoose = (p: PackageOption) => p.giftChoose || 1
const picked = (p: PackageOption) => gifts.value[p.code] ?? []
const giftMissing = (p: PackageOption) => needsGift(p) && count(p) > 0 && picked(p).length !== toChoose(p)
/** One gift: the pick replaces the last; more: ticked up to the number, all different. */
function toggleGift(p: PackageOption, code: string) {
  const now = picked(p)
  const next = toChoose(p) === 1 ? [code] : now.includes(code) ? now.filter((c) => c !== code) : now.length < toChoose(p) ? [...now, code] : now
  gifts.value = { ...gifts.value, [p.code]: next }
}

/** Everything chosen, in the order the packages are listed. */
const picks = computed(() => packages.value.filter((p) => count(p) > 0 && !p.problem))
const sets = computed(() => picks.value.reduce((n, p) => n + count(p), 0))
/** Before tax, for the footer only: the order works out its own totals. */
const value = computed(() => picks.value.reduce((sum, p) => sum + Number(p.price) * count(p), 0).toFixed(2))
const waitingForGift = computed(() => picks.value.filter(giftMissing))
const ready = computed(() => picks.value.length > 0 && !waitingForGift.value.length)

function setCount(p: PackageOption, n: number) {
  if (p.problem) return
  const next = Math.max(0, Math.min(MAX_SETS, n))
  counts.value = { ...counts.value, [p.code]: next }
  if (next > 0 && needsGift(p) && !picked(p).length && p.gifts.length === toChoose(p)) gifts.value = { ...gifts.value, [p.code]: p.gifts.map((g) => g.itemCode) }
}
/** Tapping a card shows its details, and puts one set of it on the list when it has none yet. */
function open(p: PackageOption) {
  if (p.problem) return
  chosen.value = p.code
  if (!count(p)) setCount(p, 1)
}
function plus(p: PackageOption) {
  chosen.value = p.code
  setCount(p, count(p) + 1)
}
function typed(p: PackageOption, e: Event) {
  const text = (e.target as HTMLInputElement).value.trim()
  setCount(p, /^\d+$/.test(text) ? Number(text) : 0)
}

function add() {
  if (!ready.value) return
  for (const p of picks.value) emit('add', { pkg: p, qty: String(count(p)), giftItemCodes: needsGift(p) ? picked(p) : [] })
  visible.value = false
}
</script>

<template>
  <Dialog
    v-model:visible="visible"
    data-tour="package-picker"
    modal
    :draggable="false"
    class="erp-dialog pk-dialog"
    :style="{ width: '1440px', maxWidth: '97vw' }"
    :content-style="{ padding: 0 }"
  >
    <template #header>
      <div>
        <h2 class="m-0 text-xl font-bold">Add package</h2>
        <p class="m-0 mt-1 text-[13px] text-erp-muted">{{ context }} · {{ packages.length }} packages running on {{ formatDate(docDate) }}</p>
      </div>
    </template>

    <div class="pk-body">
      <!-- Left: find and pick -->
      <section class="pk-browse">
        <div class="pk-tools">
          <label class="pk-search">
            <Search :size="16" aria-hidden="true" />
            <input v-model="query" type="search" placeholder="Search by package, code, item or gift…" aria-label="Search packages" autofocus />
            <button v-if="query" type="button" aria-label="Clear the search" @click="query = ''"><X :size="14" aria-hidden="true" /></button>
          </label>
          <select v-model="sort" class="erp-input pk-sort" aria-label="Sort packages">
            <option v-for="o in SORTS" :key="o.key" :value="o.key">{{ o.label }}</option>
          </select>
        </div>
        <div v-if="categories.length" class="pk-tabs" role="tablist" aria-label="Package categories">
          <button v-for="c in [ALL, ...categories]" :key="c" type="button" role="tab" class="pk-tab" :class="{ on: tab === c }" :aria-selected="tab === c" @click="tab = c">
            {{ c }}<span class="pk-tab-n">{{ tabCount(c) }}</span>
          </button>
        </div>

        <div data-tour="pk:cards" class="pk-scroll">
          <p v-if="loading" class="pk-empty">Loading packages…</p>
          <p v-else-if="!packages.length" class="pk-empty">No package is running on this date. Packages are made in Core.</p>
          <div v-else-if="!shown.length" class="pk-empty">
            No package matches “{{ query }}”{{ tab !== ALL ? ` in ${tab}` : '' }}.
            <button type="button" class="erp-link cursor-pointer border-0 bg-transparent p-0" @click="query = ''; tab = ALL">Show all packages</button>
          </div>
          <div v-else class="pk-grid">
            <article v-for="p in shown" :key="p.code" class="pk-card" :class="{ on: chosen === p.code, picked: count(p) > 0, off: Boolean(p.problem) }">
              <button type="button" class="pk-open" :disabled="Boolean(p.problem)" :aria-pressed="chosen === p.code" :aria-label="`Pick ${p.code} ${p.name}`" @click="open(p)">
                <div class="pk-pic">
                  <AuthImage v-if="p.pictureUrl" :src="p.pictureUrl" :alt="p.name" />
                  <div v-else class="pk-ph" aria-hidden="true">
                    <span>{{ initials(p) }}</span>
                  </div>
                  <span v-if="count(p) > 0" class="pk-count">× {{ count(p) }}</span>
                  <span v-if="p.category" class="pk-cat">{{ p.category }}</span>
                </div>
                <div class="pk-info">
                  <div class="pk-name">{{ p.name }}</div>
                  <div class="pk-code">{{ p.code }}</div>
                  <div class="pk-badges">
                    <span v-if="needsGift(p)" class="pk-badge"><Gift :size="11" aria-hidden="true" />Choose {{ toChoose(p) }} gift{{ toChoose(p) > 1 ? 's' : '' }}</span>
                    <span v-else-if="p.giftRule === 'ALWAYS' && p.gifts.length" class="pk-badge"><Gift :size="11" aria-hidden="true" />Free gift</span>
                    <span v-if="p.events?.length" class="pk-badge ev"><Sparkles :size="11" aria-hidden="true" />+ {{ p.events[0]!.name }}</span>
                  </div>
                  <div class="pk-price">RM {{ formatMoney(p.price) }}</div>
                  <div v-if="p.problem" class="pk-warn">{{ p.problem }}</div>
                  <div v-else-if="giftMissing(p)" class="pk-warn">Pick the free gift</div>
                </div>
              </button>
              <div v-if="!p.problem" class="pk-step" role="group" :aria-label="`Sets of ${p.code}`">
                <button type="button" :disabled="!count(p)" :aria-label="`One set less of ${p.code}`" @click="setCount(p, count(p) - 1)"><Minus :size="15" aria-hidden="true" /></button>
                <input :value="count(p)" inputmode="numeric" :aria-label="`Sets of ${p.code}`" @change="typed(p, $event)" @focus="chosen = p.code" />
                <button type="button" :disabled="count(p) >= MAX_SETS" :aria-label="`One set more of ${p.code}`" @click="plus(p)"><Plus :size="15" aria-hidden="true" /></button>
              </div>
            </article>
          </div>
        </div>
      </section>

      <!-- Right: the package looked at, and what is chosen -->
      <aside class="pk-side">
        <div class="pk-side-top">
        <div v-if="pkg" data-tour="pk:chosen" class="pk-detail">
          <div class="pk-detail-pic">
            <AuthImage v-if="pkg.pictureUrl" :src="pkg.pictureUrl" :alt="pkg.name" />
            <div v-else class="pk-ph" aria-hidden="true"><span>{{ initials(pkg) }}</span></div>
          </div>
          <div>
            <div class="text-[16px] font-bold leading-snug">{{ pkg.name }}</div>
            <div class="mt-0.5 font-mono text-[11px] text-erp-muted">{{ pkg.code }}</div>
            <div class="mt-1.5 flex flex-wrap items-baseline gap-x-2">
              <span class="pk-num text-[20px] font-bold">RM {{ formatMoney(pkg.price) }}</span>
              <span class="text-xs text-erp-muted">/ {{ pkg.uomCode }}</span>
              <span v-if="pkg.saves && Number(pkg.saves) > 0" class="text-xs font-semibold text-chip-done-text">saves RM {{ formatMoney(pkg.saves) }}</span>
            </div>
            <div v-if="pkg.runsUntil" class="text-xs text-erp-muted">Until {{ formatDate(pkg.runsUntil) }}</div>
          </div>

          <div class="flex items-center gap-3">
            <span class="text-[13px] font-semibold">Sets</span>
            <div class="pk-step w-[140px]" role="group" aria-label="Sets">
              <button type="button" :disabled="!count(pkg)" aria-label="One set less" @click="setCount(pkg, count(pkg) - 1)"><Minus :size="15" aria-hidden="true" /></button>
              <input id="pk-qty" :value="count(pkg)" inputmode="numeric" aria-label="Sets" @change="typed(pkg, $event)" />
              <button type="button" :disabled="count(pkg) >= MAX_SETS" aria-label="One set more" @click="plus(pkg)"><Plus :size="15" aria-hidden="true" /></button>
            </div>
          </div>

          <div v-if="needsGift(pkg)" class="pk-block">
            <div class="pk-block-h">{{ toChoose(pkg) === 1 ? 'Free gift · pick 1' : `Free gifts · pick ${toChoose(pkg)} different` }}<span class="text-erp-muted"> ({{ picked(pkg).length }}/{{ toChoose(pkg) }})</span></div>
            <label v-for="g in pkg.gifts" :key="g.itemCode" class="pk-gift" :class="{ on: picked(pkg).includes(g.itemCode) }">
              <input
                :type="toChoose(pkg) === 1 ? 'radio' : 'checkbox'"
                :name="`gift-${pkg.code}`"
                :checked="picked(pkg).includes(g.itemCode)"
                :disabled="toChoose(pkg) > 1 && !picked(pkg).includes(g.itemCode) && picked(pkg).length >= toChoose(pkg)"
                @change="toggleGift(pkg, g.itemCode)"
              />
              <span class="min-w-0">
                <span class="block truncate font-semibold">{{ g.itemName }}</span>
                <span class="block text-[11px] text-erp-muted">{{ g.itemCode }} · {{ formatQty(g.qty) }} {{ g.uomCode }} per set</span>
              </span>
            </label>
          </div>
          <div v-else-if="pkg.giftRule === 'ALWAYS' && pkg.gifts.length" class="pk-block">
            <div class="pk-block-h">Free gift</div>
            <div class="text-[13px]">{{ pkg.gifts.map((g) => g.itemName).join(', ') }}</div>
          </div>

          <div v-if="pkg.events?.length" class="pk-block ev">
            <div class="pk-block-h"><Sparkles :size="13" aria-hidden="true" class="inline align-[-2px]" /> Event gift</div>
            <div v-for="e in pkg.events" :key="e.code" class="text-[13px]">
              <span class="font-semibold">{{ e.name }}</span> · {{ e.gifts.map((g) => `${formatQty(g.qty)} × ${g.itemName}`).join(', ') }}
              <span v-if="e.runsUntil" class="text-xs text-erp-muted"> · until {{ formatDate(e.runsUntil) }}</span>
            </div>
            <div class="text-[11px] text-erp-muted">Added on top of the package's gift. Take it off on the order if the customer does not want it.</div>
          </div>

          <div class="pk-block">
            <div class="pk-block-h">What's inside</div>
            <ul class="m-0 flex list-none flex-col gap-1 p-0 text-[13px]">
              <li v-for="i in pkg.items" :key="i.itemCode" class="flex justify-between gap-2">
                <span class="min-w-0 truncate">{{ formatQty(i.qty) }} × {{ i.itemName }}</span>
                <span class="shrink-0 text-xs text-erp-muted">{{ i.unitPrice ? formatPrice(i.unitPrice) : '—' }}</span>
              </li>
            </ul>
          </div>

          <div v-if="pkg.terms" class="pk-block">
            <div class="pk-block-h">{{ termsLabel }}</div>
            <div class="max-h-[180px] overflow-y-auto whitespace-pre-line text-xs text-erp-subtle">{{ pkg.terms }}</div>
          </div>
        </div>
        <div v-else class="pk-hint">
          <Gift :size="28" aria-hidden="true" />
          <p class="m-0 font-semibold">Pick a package</p>
          <p class="m-0 text-xs text-erp-muted">Tap a card to see what it includes, choose its gifts and read its {{ termsLabel.toLowerCase() }}. Press + to add sets.</p>
        </div>

        </div>

        <!-- Always in view (8 Dec 2026): what is chosen so far, under the package looked at. -->
        <div class="pk-chosen-list">
          <div class="pk-block-h flex justify-between">
            <span>On this order</span>
            <span v-if="picks.length" class="text-erp-muted">{{ picks.length }} package{{ picks.length === 1 ? '' : 's' }} · {{ sets }} set{{ sets === 1 ? '' : 's' }}</span>
          </div>
          <p v-if="!picks.length" class="m-0 text-xs text-erp-muted">Nothing yet. Press + on a package to add it.</p>
          <div v-else class="pk-chosen-rows">
            <div v-for="p in picks" :key="p.code" class="pk-chosen-row" :class="{ on: chosen === p.code, warn: giftMissing(p) }">
              <button type="button" class="pk-chosen-name" :title="p.name" @click="chosen = p.code">
                <span class="block truncate font-semibold">{{ p.name }}</span>
                <span class="block text-[11px]" :class="giftMissing(p) ? 'text-attention' : 'text-erp-muted'">
                  {{ giftMissing(p) ? `Pick the free gift${toChoose(p) > 1 ? 's' : ''}` : `RM ${formatMoney((Number(p.price) * count(p)).toFixed(2))}` }}
                </span>
              </button>
              <div class="pk-mini" role="group" :aria-label="`Sets of ${p.code}`">
                <button type="button" :aria-label="`One set less of ${p.code}`" @click="setCount(p, count(p) - 1)"><Minus :size="12" aria-hidden="true" /></button>
                <span>{{ count(p) }}</span>
                <button type="button" :disabled="count(p) >= MAX_SETS" :aria-label="`One set more of ${p.code}`" @click="plus(p)"><Plus :size="12" aria-hidden="true" /></button>
              </div>
            </div>
          </div>
        </div>
      </aside>
    </div>

    <template #footer>
      <span class="mr-auto self-center text-[13px] text-erp-muted">
        <template v-if="waitingForGift.length">Pick the free gift{{ waitingForGift.some((p) => toChoose(p) > 1) ? 's' : '' }} for {{ waitingForGift.map((p) => (toChoose(p) > 1 ? `${p.code} (${toChoose(p)})` : p.code)).join(', ') }}.</template>
        <template v-else-if="picks.length">
          <span class="font-semibold text-erp-text">{{ picks.length }} package{{ picks.length === 1 ? '' : 's' }} · {{ sets }} set{{ sets === 1 ? '' : 's' }} · RM {{ formatMoney(value) }}</span> before tax
        </template>
        <template v-else>Tap a package or press + to choose it.</template>
      </span>
      <button type="button" class="erp-btn erp-btn-secondary" @click="visible = false">Cancel</button>
      <button type="button" data-tour="pk:add" class="erp-btn erp-btn-primary" :disabled="!ready" @click="add">Add to order</button>
    </template>
  </Dialog>
</template>

<style scoped>
.pk-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 360px;
  height: min(74vh, 780px);
  border-top: 1px solid var(--erp-border);
}
.pk-browse {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  padding: 14px 16px 0 20px;
}
.pk-tools {
  display: flex;
  gap: 10px;
}
.pk-search {
  display: flex;
  flex: 1;
  gap: 8px;
  align-items: center;
  height: 40px;
  padding: 0 12px;
  color: var(--erp-muted);
  background: var(--erp-card);
  border: 1px solid var(--erp-border);
  border-radius: 10px;
}
.pk-search:focus-within {
  border-color: var(--mod-primary);
  box-shadow: 0 0 0 3px var(--mod-light);
}
.pk-search input {
  flex: 1;
  min-width: 0;
  font: inherit;
  font-size: 14px;
  color: var(--erp-text);
  background: transparent;
  border: 0;
  outline: none;
}
.pk-search button {
  display: grid;
  place-items: center;
  padding: 2px;
  color: var(--erp-muted);
  cursor: pointer;
  background: transparent;
  border: 0;
}
.pk-sort {
  width: 190px;
  height: 40px;
}
.pk-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.pk-tab {
  display: inline-flex;
  gap: 6px;
  align-items: center;
  padding: 5px 12px;
  font-size: 13px;
  font-weight: 600;
  color: var(--erp-text);
  cursor: pointer;
  background: var(--erp-card);
  border: 1px solid var(--erp-border);
  border-radius: 999px;
}
.pk-tab-n {
  min-width: 20px;
  padding: 0 6px;
  font-size: 11px;
  line-height: 18px;
  color: var(--erp-muted);
  text-align: center;
  background: var(--erp-head-bg);
  border-radius: 999px;
}
.pk-tab.on {
  color: var(--erp-on-dark);
  background: var(--mod-primary);
  border-color: var(--mod-primary);
}
.pk-tab.on .pk-tab-n {
  color: var(--mod-primary);
  background: var(--erp-on-dark);
}
.pk-scroll {
  flex: 1;
  min-height: 0;
  padding: 2px 6px 16px 2px;
  overflow-y: auto;
}
.pk-empty {
  margin: 0;
  padding: 40px 0;
  font-size: 13px;
  color: var(--erp-muted);
  text-align: center;
}
.pk-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(208px, 1fr));
  gap: 14px;
}
.pk-card {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--erp-card);
  border: 1px solid var(--erp-border);
  border-radius: 14px;
  transition: transform 0.15s ease, box-shadow 0.15s ease, border-color 0.15s ease;
}
.pk-card:hover:not(.off) {
  border-color: var(--mod-light-border);
  box-shadow: 0 8px 22px -12px var(--mod-glow);
  transform: translateY(-2px);
}
.pk-card.picked {
  border-color: var(--mod-light-border);
  box-shadow: inset 0 0 0 1px var(--mod-light-border);
}
.pk-card.on {
  border-color: var(--mod-primary);
  box-shadow: 0 0 0 2px var(--mod-primary);
}
.pk-card.off {
  opacity: 0.55;
}
.pk-open {
  display: flex;
  flex: 1;
  flex-direction: column;
  padding: 0;
  font: inherit;
  color: var(--erp-text);
  text-align: left;
  cursor: pointer;
  background: transparent;
  border: 0;
}
.pk-open:disabled {
  cursor: not-allowed;
}
.pk-pic {
  position: relative;
  aspect-ratio: 4 / 3;
  overflow: hidden;
  background: var(--erp-head-bg);
}
.pk-ph {
  display: grid;
  place-items: center;
  width: 100%;
  height: 100%;
  background: linear-gradient(135deg, var(--mod-grad-from), var(--mod-grad-to));
}
.pk-ph span {
  font-size: 34px;
  font-weight: 800;
  letter-spacing: 0.04em;
  color: var(--erp-on-dark);
  opacity: 0.9;
}
.pk-count {
  position: absolute;
  top: 8px;
  right: 8px;
  padding: 2px 9px;
  font-size: 12px;
  font-weight: 700;
  color: var(--erp-on-dark);
  background: var(--mod-primary);
  border-radius: 999px;
}
.pk-cat {
  position: absolute;
  bottom: 8px;
  left: 8px;
  max-width: calc(100% - 16px);
  padding: 1px 8px;
  overflow: hidden;
  font-size: 10.5px;
  font-weight: 700;
  line-height: 18px;
  color: var(--mod-primary);
  text-overflow: ellipsis;
  white-space: nowrap;
  background: var(--erp-card);
  border-radius: 999px;
}
.pk-info {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 4px;
  padding: 10px 12px 8px;
}
.pk-name {
  display: -webkit-box;
  min-height: 2.6em;
  overflow: hidden;
  font-size: 13.5px;
  font-weight: 700;
  line-height: 1.3;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
.pk-code {
  overflow: hidden;
  font-family: ui-monospace, monospace;
  font-size: 10.5px;
  color: var(--erp-muted);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pk-badges {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  min-height: 20px;
}
.pk-badge {
  display: inline-flex;
  gap: 3px;
  align-items: center;
  max-width: 100%;
  padding: 1px 7px;
  overflow: hidden;
  font-size: 10.5px;
  font-weight: 600;
  line-height: 17px;
  color: var(--mod-primary);
  text-overflow: ellipsis;
  white-space: nowrap;
  background: var(--mod-light);
  border-radius: 999px;
}
.pk-badge.ev {
  color: var(--chip-done-text);
  background: var(--chip-done-bg);
}
.pk-price {
  margin-top: auto;
  font-size: 17px;
  font-weight: 800;
}
.pk-warn {
  font-size: 11px;
  font-weight: 600;
  color: var(--attention-text);
}
.pk-step {
  display: grid;
  grid-template-columns: 38px 1fr 38px;
  height: 36px;
  margin: 0 12px 12px;
  overflow: hidden;
  background: var(--erp-card);
  border: 1px solid var(--erp-border);
  border-radius: 10px;
}
.pk-side .pk-step {
  margin: 0;
}
.pk-step button {
  display: grid;
  place-items: center;
  padding: 0;
  color: var(--erp-text);
  cursor: pointer;
  background: var(--erp-head-bg);
  border: 0;
}
.pk-step button:hover:not(:disabled) {
  color: var(--erp-on-dark);
  background: var(--mod-primary);
}
.pk-step button:disabled {
  cursor: not-allowed;
  opacity: 0.4;
}
.pk-step input {
  width: 100%;
  min-width: 0;
  font: inherit;
  font-size: 14px;
  font-weight: 700;
  color: var(--erp-text);
  text-align: center;
  background: transparent;
  border: 0;
  border-inline: 1px solid var(--erp-border);
  outline: none;
}
.pk-side {
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: var(--erp-head-bg);
  border-left: 1px solid var(--erp-border);
}
.pk-side-top {
  flex: 1;
  min-height: 0;
  padding: 14px 18px 16px;
  overflow-y: auto;
}
.pk-detail {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.pk-detail-pic {
  aspect-ratio: 16 / 10;
  overflow: hidden;
  border-radius: 12px;
}
.pk-block {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  background: var(--erp-card);
  border: 1px solid var(--erp-border);
  border-radius: 10px;
}
.pk-block.ev {
  border-color: var(--chip-done-border, var(--erp-border));
}
.pk-block-h {
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.02em;
  color: var(--erp-subtle);
}
.pk-gift {
  display: flex;
  gap: 8px;
  align-items: center;
  padding: 6px 8px;
  font-size: 13px;
  cursor: pointer;
  border: 1px solid var(--erp-border);
  border-radius: 8px;
}
.pk-gift.on {
  background: var(--mod-light);
  border-color: var(--mod-light-border);
}
.pk-hint {
  display: flex;
  flex-direction: column;
  gap: 6px;
  align-items: center;
  padding: 40px 12px;
  color: var(--erp-muted);
  text-align: center;
}
.pk-chosen-list {
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  gap: 8px;
  max-height: 42%;
  padding: 12px 18px 14px;
  background: var(--erp-card);
  border-top: 1px solid var(--erp-border);
  box-shadow: 0 -8px 16px -14px var(--mod-glow);
}
.pk-chosen-rows {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-height: 0;
  overflow-y: auto;
}
.pk-chosen-row {
  display: flex;
  gap: 8px;
  align-items: center;
  padding: 6px 8px 6px 10px;
  background: var(--erp-head-bg);
  border: 1px solid var(--erp-border);
  border-radius: 8px;
}
.pk-chosen-row.on {
  border-color: var(--mod-primary);
}
.pk-chosen-row.warn {
  border-color: var(--attention-text);
}
.pk-chosen-name {
  flex: 1;
  min-width: 0;
  padding: 0;
  font: inherit;
  font-size: 13px;
  color: var(--erp-text);
  text-align: left;
  cursor: pointer;
  background: transparent;
  border: 0;
}
.pk-mini {
  display: grid;
  grid-template-columns: 24px 28px 24px;
  align-items: center;
  height: 26px;
  overflow: hidden;
  font-size: 12px;
  font-weight: 700;
  text-align: center;
  background: var(--erp-card);
  border: 1px solid var(--erp-border);
  border-radius: 7px;
}
.pk-mini button {
  display: grid;
  place-items: center;
  height: 100%;
  padding: 0;
  color: var(--erp-text);
  cursor: pointer;
  background: transparent;
  border: 0;
}
.pk-mini button:hover:not(:disabled) {
  color: var(--erp-on-dark);
  background: var(--mod-primary);
}
@media (max-width: 900px) {
  .pk-body {
    grid-template-columns: 1fr;
    height: auto;
    max-height: 80vh;
  }
  .pk-side {
    border-top: 1px solid var(--erp-border);
    border-left: 0;
  }
  .pk-side-top {
    overflow: visible;
  }
}
</style>
