<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import PrintPreview from '@/components/erp/PrintPreview.vue'
import PrintSheet, { type PrintColumn, type PrintFact, type PrintParty, type PrintRow, type PrintTotal } from '@/components/erp/PrintSheet.vue'
import SwitchToggle from '@/components/erp/SwitchToggle.vue'
import { useSession } from '@/composables/useSession'
import { formatDate } from '@/utils/format'
import { coreStockApi, type StockTakeSheet } from '../stock'

/**
 * C22 · Print sheet of a stock take: an A4 page for the branch's file, with the count by item, the tags not found and
 * signature lines for who counted and who checked. The browser's own print; "Save as PDF" gives the PDF.
 */
const route = useRoute()
const { state } = useSession()
const sheet = ref<StockTakeSheet | null>(null)
const options = ref({ missing: true, signatures: true })

onMounted(async () => {
  sheet.value = await coreStockApi.take(String(route.params.id))
})

const diff = (d: number | null) => (d === null ? '—' : d > 0 ? `+${d}` : String(d))

const parties = computed((): PrintParty[] => {
  const s = sheet.value
  if (!s) return []
  return [{ label: 'Warehouse', lines: [s.warehouseName ?? s.warehouse ?? '—', ...(s.warehouse && s.warehouseName ? [s.warehouse] : []), ...(s.location ? [s.location] : [])] }]
})

const facts = computed((): PrintFact[] => {
  const s = sheet.value
  if (!s) return []
  return [
    { label: 'Counted on', value: s.date ? formatDate(s.date) : '—' },
    { label: 'Counted by', value: s.countedBy ?? '—' },
    { label: 'Counted', value: s.kind },
    { label: 'Racks', value: s.racks ?? '—' },
    { label: 'Status', value: s.statusLabel },
  ]
})

const columns: PrintColumn[] = [
  { key: 'no', label: '#' },
  { key: 'item', label: 'Item' },
  { key: 'name', label: 'Name · racks', wrap: true },
  { key: 'expected', label: 'Expected', align: 'right' },
  { key: 'found', label: 'Found', align: 'right' },
  { key: 'diff', label: 'Difference', align: 'right' },
]

const rows = computed((): PrintRow[] =>
  (sheet.value?.items ?? []).map((i, n) => ({
    no: String(n + 1),
    item: { text: i.itemCode, bold: true },
    name: { text: i.name, sub: i.racks ? [i.racks] : [] },
    expected: String(i.expected),
    found: i.found === null ? '—' : String(i.found),
    diff: diff(i.difference),
  })),
)

const totals = computed((): PrintTotal[] => {
  const s = sheet.value
  if (!s) return []
  const d = s.totals.found === null ? null : s.totals.found - s.totals.expected
  return [
    { label: 'Expected', value: String(s.totals.expected) },
    { label: 'Found', value: s.totals.found === null ? '—' : String(s.totals.found) },
    { label: 'Difference', value: diff(d), strong: true },
  ]
})

const notes = computed(() => {
  const s = sheet.value
  if (!s || !options.value.missing || !s.missing.length) return []
  const text = s.missing.map((m) => `${m.itemCode} · serial ${m.serial ?? '—'} · ${m.rack ?? '—'}${m.adjustment ? ` · ${m.adjustment}` : ''}`).join('\n')
  return [{ label: `Tags not found (${s.missing.length})`, text }]
})
</script>

<template>
  <PrintPreview
    module="core"
    :back-to="`/core/stock/takes/${route.params.id}`"
    :back-label="sheet?.code ?? 'stock take'"
    :heading="`Print preview · ${sheet?.code ?? ''} · ${sheet?.warehouseName ?? ''}`"
    :footer="`${sheet?.code ?? ''} · Stock take sheet from the warehouse system.`"
    :file-title="sheet ? `${sheet.code} · stock take sheet` : 'Print preview'"
    :ready="!!sheet"
  >
    <template #options>
      <span class="font-bold">Include</span>
      <div class="flex flex-col">
        <div class="flex items-center justify-between border-b border-erp-row py-2">
          <span>Tags not found</span><SwitchToggle v-model="options.missing" label="Tags not found" />
        </div>
        <div class="flex items-center justify-between border-b border-erp-row py-2">
          <span>Signature lines</span><SwitchToggle v-model="options.signatures" label="Signature lines" />
        </div>
      </div>
      <p class="m-0 mt-auto text-xs text-erp-muted">The count itself is made and kept in the WMS; this sheet is for the branch's file.</p>
    </template>

    <PrintSheet
      v-if="sheet"
      :company="state.tenantName || 'Stock take'"
      title="STOCK TAKE SHEET"
      :doc-no="sheet.code"
      :doc-note="sheet.statusLabel"
      :parties="parties"
      :facts="facts"
      :columns="columns"
      :rows="rows"
      :totals="totals"
      :notes="notes"
      :signatures="options.signatures ? ['Counted by', 'Checked by'] : []"
    />
  </PrintPreview>
</template>
