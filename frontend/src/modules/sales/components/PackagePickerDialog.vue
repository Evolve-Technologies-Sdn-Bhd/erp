<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import { Minus, Plus } from '@lucide/vue'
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

watch(visible, async (open) => {
  if (!open) return
  chosen.value = null
  counts.value = {}
  gifts.value = {}
  tab.value = ALL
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
const shown = computed(() => (tab.value === ALL ? packages.value : packages.value.filter((p) => (p.category ?? OTHER) === tab.value)))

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

const itemsText = (p: PackageOption) => p.items.map((i) => `${formatQty(i.qty)} × ${i.itemName}`).join(', ')
function giftText(p: PackageOption) {
  if (p.giftRule === 'NONE' || !p.gifts.length) return 'No gift'
  if (p.giftRule === 'ALWAYS') return p.gifts.map((g) => g.itemName).join(', ')
  return `Choose ${toChoose(p)} of ${p.gifts.length}`
}

function add() {
  if (!ready.value) return
  for (const p of picks.value) emit('add', { pkg: p, qty: String(count(p)), giftItemCodes: needsGift(p) ? picked(p) : [] })
  visible.value = false
}
</script>

<template>
  <Dialog v-model:visible="visible" data-tour="package-picker" modal :draggable="false" class="erp-dialog" :style="{ width: '1120px', maxWidth: '96vw' }">
    <template #header>
      <div>
        <h2 class="m-0 text-xl font-bold">Add package</h2>
        <p class="m-0 mt-1 text-[13px] text-erp-muted">{{ context }} · packages running on {{ formatDate(docDate) }}</p>
      </div>
    </template>

    <div class="flex flex-col gap-3">
      <div v-if="categories.length" class="flex flex-wrap gap-1.5" role="tablist" aria-label="Package categories">
        <button v-for="c in [ALL, ...categories]" :key="c" type="button" role="tab" class="pk-tab" :class="{ on: tab === c }" :aria-selected="tab === c" @click="tab = c">{{ c }}</button>
      </div>

      <div data-tour="pk:cards" class="max-h-[420px] overflow-y-auto pr-1">
        <p v-if="loading" class="m-0 py-6 text-center text-[13px] text-erp-muted">Loading…</p>
        <p v-else-if="!packages.length" class="m-0 py-6 text-center text-[13px] text-erp-muted">No package is running on this date. Packages are made in Core.</p>
        <div v-else class="grid grid-cols-5 gap-2.5">
          <div v-for="p in shown" :key="p.code" class="pk-card" :class="{ on: chosen === p.code, picked: count(p) > 0, off: Boolean(p.problem) }">
            <button type="button" class="pk-open" :disabled="Boolean(p.problem)" :aria-pressed="chosen === p.code" :aria-label="`Pick ${p.code} ${p.name}`" @click="open(p)">
              <div class="aspect-square overflow-hidden rounded-md border border-erp-border bg-erp-head">
                <AuthImage :src="p.pictureUrl" :alt="p.name" />
              </div>
              <div class="mt-1.5 flex items-center justify-between gap-1">
                <span class="truncate font-mono text-[11px] font-semibold text-erp-muted">{{ p.code }}</span>
                <span v-if="p.category" class="pk-cat">{{ p.category }}</span>
              </div>
              <div class="line-clamp-2 min-h-[2.5em] text-[13px] font-semibold leading-tight">{{ p.name }}</div>
              <div class="mt-0.5 text-[14px] font-bold">RM {{ formatMoney(p.price) }}</div>
              <div v-if="p.problem" class="text-[11px] font-semibold text-attention">{{ p.problem }}</div>
              <div v-else-if="giftMissing(p)" class="text-[11px] font-semibold text-attention">Pick the free gift</div>
            </button>
            <div v-if="!p.problem" class="pk-step" role="group" :aria-label="`Sets of ${p.code}`">
              <button type="button" :disabled="!count(p)" :aria-label="`One set less of ${p.code}`" @click="setCount(p, count(p) - 1)"><Minus :size="14" aria-hidden="true" /></button>
              <input :value="count(p)" inputmode="numeric" :aria-label="`Sets of ${p.code}`" @change="typed(p, $event)" @focus="chosen = p.code" />
              <button type="button" :disabled="count(p) >= MAX_SETS" :aria-label="`One set more of ${p.code}`" @click="plus(p)"><Plus :size="14" aria-hidden="true" /></button>
            </div>
          </div>
        </div>
      </div>

      <div v-if="pkg" data-tour="pk:chosen" class="grid grid-cols-[120px_1fr] items-start gap-x-4 gap-y-2.5 rounded-lg border border-erp-border px-4 py-3 text-[13px]">
        <span class="font-semibold">Package</span>
        <div>
          <span class="font-semibold">{{ pkg.name }}</span>
          <span class="text-erp-muted"> · {{ pkg.code }} · RM {{ formatMoney(pkg.price) }} / {{ pkg.uomCode }}</span>
          <span v-if="pkg.saves" class="text-erp-muted"> · saves {{ formatMoney(pkg.saves) }}</span>
          <span v-if="pkg.runsUntil" class="text-erp-muted"> · until {{ formatDate(pkg.runsUntil) }}</span>
          <div class="text-xs text-erp-muted">{{ itemsText(pkg) }} · Gift: {{ giftText(pkg) }}</div>
        </div>
        <span class="pt-1.5 font-semibold">Sets</span>
        <div class="flex items-center gap-2">
          <div class="pk-step w-[132px]" role="group" aria-label="Sets">
            <button type="button" :disabled="!count(pkg)" aria-label="One set less" @click="setCount(pkg, count(pkg) - 1)"><Minus :size="14" aria-hidden="true" /></button>
            <input id="pk-qty" :value="count(pkg)" inputmode="numeric" aria-label="Sets" @change="typed(pkg, $event)" />
            <button type="button" :disabled="count(pkg) >= MAX_SETS" aria-label="One set more" @click="plus(pkg)"><Plus :size="14" aria-hidden="true" /></button>
          </div>
          <span v-if="!count(pkg)" class="text-xs text-erp-muted">Not on the list: press + to add it.</span>
        </div>
        <template v-if="needsGift(pkg)">
          <span class="font-semibold">{{ toChoose(pkg) === 1 ? 'Free gift' : `Free gifts (choose ${toChoose(pkg)})` }}</span>
          <div class="flex flex-col gap-1.5">
            <label v-for="g in pkg.gifts" :key="g.itemCode" class="flex items-center gap-2">
              <input
                :type="toChoose(pkg) === 1 ? 'radio' : 'checkbox'"
                :name="`gift-${pkg.code}`"
                :checked="picked(pkg).includes(g.itemCode)"
                :disabled="toChoose(pkg) > 1 && !picked(pkg).includes(g.itemCode) && picked(pkg).length >= toChoose(pkg)"
                @change="toggleGift(pkg, g.itemCode)"
              />
              {{ g.itemName }} <span class="text-erp-muted">· {{ g.itemCode }} · {{ formatQty(g.qty) }} {{ g.uomCode }} per set</span>
            </label>
          </div>
        </template>
        <template v-if="pkg.events?.length">
          <span class="font-semibold">Event gifts</span>
          <div class="flex flex-col gap-0.5 text-xs">
            <span v-for="e in pkg.events" :key="e.code">
              <span class="font-semibold text-chip-done-text">{{ e.name }}</span> · {{ e.gifts.map((g) => `${formatQty(g.qty)} × ${g.itemName}`).join(', ') }}
              <span v-if="e.runsUntil" class="text-erp-muted"> · until {{ e.runsUntil }}</span>
            </span>
            <span class="text-erp-muted">Added on top of the package's gift. Take it off on the order if the customer does not want it.</span>
          </div>
        </template>
        <template v-if="pkg.terms">
          <span class="font-semibold">{{ termsLabel }}</span>
          <div class="max-h-[140px] overflow-y-auto whitespace-pre-line text-xs text-erp-subtle">{{ pkg.terms }}</div>
        </template>
        <span class="font-semibold">On the order</span>
        <div class="text-xs text-erp-muted">
          One package line, kept as its items at the package's prices:
          <span v-for="(i, n) in pkg.items" :key="i.itemCode">{{ n ? ', ' : '' }}{{ i.itemCode }} {{ i.unitPrice ? formatPrice(i.unitPrice) : '—' }}</span>.
          The gift goes on the order at 0.00 and leaves with the delivery.
        </div>
      </div>
    </div>

    <template #footer>
      <span class="mr-auto self-center text-[13px] text-erp-muted">
        <template v-if="waitingForGift.length">Pick the free gift{{ waitingForGift.some((p) => toChoose(p) > 1) ? 's' : '' }} for {{ waitingForGift.map((p) => (toChoose(p) > 1 ? `${p.code} (${toChoose(p)})` : p.code)).join(', ') }}.</template>
        <template v-else-if="picks.length">
          {{ picks.length }} package{{ picks.length === 1 ? '' : 's' }} · {{ sets }} set{{ sets === 1 ? '' : 's' }} · RM {{ formatMoney(value) }} before tax
        </template>
        <template v-else>Tap a package or press + to choose it.</template>
      </span>
      <button type="button" class="erp-btn erp-btn-secondary" @click="visible = false">Cancel</button>
      <button type="button" data-tour="pk:add" class="erp-btn erp-btn-primary" :disabled="!ready" @click="add">Add to order</button>
    </template>
  </Dialog>
</template>

<style scoped>
.pk-tab {
  padding: 4px 12px;
  font-size: 13px;
  font-weight: 600;
  color: var(--erp-text);
  cursor: pointer;
  background: var(--erp-card);
  border: 1px solid var(--erp-border);
  border-radius: 999px;
}
.pk-tab.on {
  color: var(--erp-on-dark);
  background: var(--mod-primary);
  border-color: var(--mod-primary);
}
.pk-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px;
  background: var(--erp-card);
  border: 1px solid var(--erp-border);
  border-radius: 10px;
}
.pk-card:hover:not(.off) {
  border-color: var(--mod-light-border);
}
.pk-card.picked {
  background: var(--mod-light);
  border-color: var(--mod-light-border);
}
.pk-card.on {
  border-color: var(--mod-primary);
  box-shadow: 0 0 0 1px var(--mod-primary);
}
.pk-card.off {
  opacity: 0.55;
}
.pk-open {
  display: flex;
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
.pk-cat {
  flex-shrink: 1;
  min-width: 0;
  padding: 0 6px;
  overflow: hidden;
  font-size: 10.5px;
  font-weight: 600;
  line-height: 18px;
  color: var(--mod-primary);
  text-overflow: ellipsis;
  white-space: nowrap;
  background: var(--erp-card);
  border: 1px solid var(--mod-light-border);
  border-radius: 999px;
}
.pk-step {
  display: grid;
  grid-template-columns: 30px 1fr 30px;
  height: 30px;
  overflow: hidden;
  background: var(--erp-card);
  border: 1px solid var(--erp-border);
  border-radius: 8px;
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
  color: var(--mod-primary);
}
.pk-step button:disabled {
  cursor: not-allowed;
  opacity: 0.4;
}
.pk-step input {
  width: 100%;
  min-width: 0;
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  text-align: center;
  background: transparent;
  border: 0;
  border-inline: 1px solid var(--erp-border);
  outline: none;
}
</style>
