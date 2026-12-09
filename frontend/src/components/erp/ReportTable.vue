<script setup lang="ts" generic="T">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Search, X } from '@lucide/vue'
import Pager from './Pager.vue'

/**
 * A report's table in a card (9 Dec 2026): the title, a search over the rows and their count on top, the table in a box
 * of its own height with the header kept in view, and pages at the foot, so a long report never makes the whole page
 * scroll. Printing (the report's PDF) shows every row. The rows come whole from the report; nothing is asked again.
 *
 * Slots: `head` (the header row), default `{ rows }` (the body for the rows of this page), `foot` (a totals row, shown on
 * the last page and when printing), `note` (a line under the table).
 */
const props = withDefaults(
  defineProps<{
    title: string
    rows: T[]
    /** The text a row is found by; every word typed must be in it. Leave out for no search. */
    searchText?: (row: T) => string
    placeholder?: string
    /** "order", "customer" … for the count. */
    noun?: string
    plural?: string
    pageSize?: number
    /** Columns, for the empty row. */
    cols: number
    empty?: string
    /** A short side table: fewer rows to a page, no rows-per-page choice. */
    compact?: boolean
  }>(),
  { placeholder: 'Search', noun: 'row', plural: undefined, pageSize: 20, empty: 'Nothing to show.', searchText: undefined, compact: false },
)

const search = ref('')
const page = ref(1)
const size = ref(props.compact ? Math.min(props.pageSize, 10) : props.pageSize)
const printing = ref(false)

const matches = computed(() => {
  const words = search.value.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length || !props.searchText) return props.rows
  return props.rows.filter((r) => {
    const t = props.searchText!(r).toLowerCase()
    return words.every((w) => t.includes(w))
  })
})
const pages = computed(() => Math.max(1, Math.ceil(matches.value.length / size.value)))
const shown = computed(() => (printing.value ? matches.value : matches.value.slice((page.value - 1) * size.value, page.value * size.value)))
const onLastPage = computed(() => printing.value || page.value >= pages.value)
watch([search, () => props.rows], () => (page.value = 1))
watch(pages, (n) => {
  if (page.value > n) page.value = n
})

const word = (n: number) => (n === 1 ? props.noun : (props.plural ?? `${props.noun}s`))
const count = computed(() => {
  const all = props.rows.length
  return search.value.trim() ? `${matches.value.length.toLocaleString()} of ${all.toLocaleString()} match` : `${all.toLocaleString()} ${word(all)}`
})
const canSearch = computed(() => Boolean(props.searchText) && props.rows.length > size.value)

const scroller = ref<HTMLElement | null>(null)
function goTo(p: number) {
  page.value = p
  scroller.value?.scrollTo({ top: 0 })
}

const before = () => (printing.value = true)
const after = () => (printing.value = false)
onMounted(() => {
  window.addEventListener('beforeprint', before)
  window.addEventListener('afterprint', after)
})
onBeforeUnmount(() => {
  window.removeEventListener('beforeprint', before)
  window.removeEventListener('afterprint', after)
})
</script>

<template>
  <section class="erp-card flex min-w-0 flex-col overflow-hidden">
    <header class="flex flex-wrap items-center gap-3 border-b border-erp-border px-5 py-3">
      <h2 class="m-0 text-[15px] font-bold">{{ title }}</h2>
      <span class="text-xs text-erp-muted">{{ count }}</span>
      <slot name="tools" />
      <label v-if="canSearch" class="relative ml-auto w-full max-w-[280px] print:hidden">
        <Search :size="15" class="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-erp-muted" aria-hidden="true" />
        <input v-model="search" type="search" class="erp-input h-8 w-full rounded-full pr-8 pl-8 text-[13px]" :placeholder="placeholder" :aria-label="`Search ${title.toLowerCase()}`" />
        <button v-if="search" type="button" class="absolute top-1/2 right-2 -translate-y-1/2 text-erp-muted hover:text-erp-text" aria-label="Clear the search" @click="search = ''">
          <X :size="14" aria-hidden="true" />
        </button>
      </label>
    </header>

    <div ref="scroller" class="report-scroll overflow-auto" :class="compact ? 'max-h-[440px]' : 'max-h-[640px]'">
      <table class="erp-table">
        <thead><slot name="head" /></thead>
        <tbody>
          <tr v-if="!shown.length">
            <td :colspan="cols" class="py-8 text-center text-erp-muted">{{ search.trim() ? 'Nothing matches the search.' : empty }}</td>
          </tr>
          <slot :rows="shown" />
          <slot v-if="onLastPage && shown.length" name="foot" />
        </tbody>
      </table>
    </div>

    <footer v-if="pages > 1 || $slots.note" class="flex flex-col gap-2 border-t border-erp-border px-5 py-2.5">
      <div v-if="pages > 1" class="print:hidden">
        <Pager :page="page" :page-size="size" :total="matches.length" :sizes="compact ? undefined : [20, 50, 100]" @change="goTo" @size="(n) => ((size = n), goTo(1))" />
      </div>
      <slot name="note" />
    </footer>
  </section>
</template>

<style scoped>
.report-scroll :deep(thead th) {
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--erp-card);
}
@media print {
  .report-scroll {
    max-height: none;
    overflow: visible;
  }
}
</style>
