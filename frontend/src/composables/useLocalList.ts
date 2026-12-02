import { computed, ref, watch, type Ref } from 'vue'

/**
 * A short list the page loads whole (units, tax codes, warehouses, roles …), shown in the shared list box like every
 * other list (2 Dec 2026): a search over each row's text, where every word must match, and pages of `pageSize`.
 * Lists the server pages and filters use useListPage instead.
 */
export function useLocalList<T>(rows: Ref<T[]>, text: (row: T) => string, pageSize = 25) {
  const search = ref('')
  const page = ref(1)
  const matches = computed(() => {
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean)
    if (!words.length) return rows.value
    return rows.value.filter((r) => {
      const t = text(r).toLowerCase()
      return words.every((w) => t.includes(w))
    })
  })
  const pages = computed(() => Math.max(1, Math.ceil(matches.value.length / pageSize)))
  watch(search, () => (page.value = 1))
  watch(pages, (n) => {
    if (page.value > n) page.value = n
  })
  const shown = computed(() => matches.value.slice((page.value - 1) * pageSize, page.value * pageSize))
  /** "12 units", or "3 of 12 match" while searching. */
  const count = (noun: string, plural = `${noun}s`) =>
    computed(() => {
      const all = rows.value.length
      const word = (n: number) => (n === 1 ? noun : plural)
      return search.value.trim() ? `${matches.value.length} of ${all} match` : `${all} ${word(all)}`
    })
  return { search, page, pageSize, matches, shown, count }
}
