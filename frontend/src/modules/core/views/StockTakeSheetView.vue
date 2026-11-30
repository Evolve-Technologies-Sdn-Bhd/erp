<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { Printer } from '@lucide/vue'
import SideCard from '@/components/erp/SideCard.vue'
import StatusChip from '@/components/erp/StatusChip.vue'
import { usePageCrumb } from '@/composables/usePageCrumb'
import { formatDate } from '@/utils/format'
import StockPage from '../components/StockPage.vue'
import { coreStockApi, type StockTakeSheet } from '../stock'

/** C22 · One stock take (CoreStockTakeSheet.html): by item what was expected and found, and the tags not found. */
const route = useRoute()
const setCrumb = usePageCrumb()
const sheet = ref<StockTakeSheet | null>(null)
const failed = ref(false)

onMounted(async () => {
  try {
    sheet.value = await coreStockApi.take(String(route.params.id))
    setCrumb(sheet.value.code)
  } catch {
    failed.value = true
  }
})

const subtitle = computed(() => {
  const s = sheet.value
  if (!s) return ''
  return [s.warehouseName && s.warehouse ? `${s.warehouseName} · ${s.warehouse}` : (s.warehouseName ?? s.warehouse), s.location, s.date ? `counted ${formatDate(s.date)}` : null, s.countedBy ? `by ${s.countedBy}` : null].filter(Boolean).join(' · ')
})
const diffClass = (d: number | null) => (d === null ? 'text-erp-subtle' : d < 0 ? 'font-semibold text-note-error-text' : d > 0 ? 'font-semibold text-chip-done-text' : 'text-erp-muted')
const diffText = (d: number | null) => (d === null ? '—' : d > 0 ? `+${d}` : String(d))
const totalDiff = computed(() => (sheet.value?.totals.found === null || !sheet.value ? null : sheet.value.totals.found - sheet.value.totals.expected))
</script>

<template>
  <StockPage :title="sheet ? `Stock take ${sheet.code}` : 'Stock take'" :subtitle="subtitle" :source="sheet?.source" :failed="failed">
    <template #actions>
      <RouterLink v-if="sheet" :to="`/core/stock/takes/${sheet.id}/print`" class="erp-btn erp-btn-secondary"><Printer :size="14" aria-hidden="true" />Print sheet</RouterLink>
    </template>

    <div v-if="!sheet && !failed" class="erp-card px-6 py-10 text-center text-[13px] text-erp-muted">Loading…</div>

    <div v-if="sheet" class="grid items-start gap-4 grid-cols-[minmax(0,1fr)_320px]">
      <div class="flex min-w-0 flex-col gap-4">
        <section class="erp-card flex flex-col gap-3 px-[18px] py-4">
          <div class="flex items-center justify-between"><h2 class="m-0 text-[15px] font-bold">By item</h2><StatusChip :status="sheet.statusLabel" :label="sheet.statusLabel" :group="sheet.statusGroup" /></div>
          <table class="erp-table">
            <thead>
              <tr><th>Item code</th><th>Name</th><th>Racks</th><th class="num">Expected</th><th class="num">Found</th><th class="num">Difference</th></tr>
            </thead>
            <tbody>
              <tr v-for="i in sheet.items" :key="i.itemCode">
                <td class="font-semibold">{{ i.itemCode }}</td>
                <td>{{ i.name }}</td>
                <td class="text-erp-muted">{{ i.racks || '—' }}</td>
                <td class="num">{{ i.expected }}</td>
                <td class="num">{{ i.found ?? '—' }}</td>
                <td class="num" :class="diffClass(i.difference)">{{ diffText(i.difference) }}</td>
              </tr>
            </tbody>
            <tfoot>
              <tr><td colspan="3" class="font-bold">Total</td><td class="num font-bold">{{ sheet.totals.expected }}</td><td class="num font-bold">{{ sheet.totals.found ?? '—' }}</td><td class="num" :class="diffClass(totalDiff)">{{ diffText(totalDiff) }}</td></tr>
            </tfoot>
          </table>
        </section>

        <section class="erp-card flex flex-col gap-3 px-[18px] py-4">
          <div class="flex items-center justify-between">
            <h2 class="m-0 text-[15px] font-bold">Tags not found</h2>
            <span class="text-[13px] text-erp-muted">{{ sheet.missing.length }} of {{ sheet.totals.expected }}</span>
          </div>
          <p v-if="!sheet.missing.length" class="m-0 text-[13px] text-erp-muted">{{ sheet.totals.found === null ? 'Still counting in the WMS.' : 'Every tag was found.' }}</p>
          <table v-else class="erp-table">
            <thead>
              <tr><th>Tag (EPC)</th><th>Serial</th><th>Item</th><th>Last place</th><th>Adjustment</th></tr>
            </thead>
            <tbody>
              <tr v-for="m in sheet.missing" :key="m.epc ?? m.serial ?? m.itemCode">
                <td class="font-mono text-xs text-erp-muted">{{ m.epc ?? '—' }}</td>
                <td>{{ m.serial ?? '—' }}</td>
                <td class="font-semibold">{{ m.itemCode }}</td>
                <td>{{ m.rack ?? '—' }}</td>
                <td>
                  <RouterLink v-if="m.adjustment" :to="{ path: '/core/stock/adjustments', query: { q: m.adjustment } }" class="erp-link font-semibold">{{ m.adjustment }}</RouterLink>
                  <span v-else class="text-erp-muted">Not adjusted yet</span>
                </td>
              </tr>
            </tbody>
          </table>
        </section>
      </div>

      <div class="flex flex-col gap-4">
        <SideCard title="Count">
          <dl class="m-0 grid grid-cols-[110px_1fr] gap-x-3 gap-y-2 text-[13px]">
            <dt class="text-erp-muted">Counted</dt><dd class="m-0 font-medium">{{ sheet.kind }}</dd>
            <dt class="text-erp-muted">Warehouse</dt><dd class="m-0 font-medium">{{ sheet.warehouseName ?? sheet.warehouse ?? '—' }}</dd>
            <dt class="text-erp-muted">Location</dt><dd class="m-0 font-medium">{{ sheet.location ?? '—' }}</dd>
            <dt class="text-erp-muted">Racks</dt><dd class="m-0 font-medium">{{ sheet.racks ?? '—' }}</dd>
            <dt class="text-erp-muted">Counted by</dt><dd class="m-0 font-medium">{{ sheet.countedBy ?? '—' }}</dd>
            <dt class="text-erp-muted">Date</dt><dd class="m-0 font-medium">{{ sheet.date ? formatDate(sheet.date) : '—' }}</dd>
          </dl>
        </SideCard>
        <SideCard title="What happens next">
          <p v-if="sheet.adjustments.length" class="m-0 text-[13px] leading-relaxed text-erp-muted">
            The difference went to
            <template v-for="(a, n) in sheet.adjustments" :key="a"><template v-if="n">, </template><RouterLink :to="{ path: '/core/stock/adjustments', query: { q: a } }" class="erp-link font-semibold">{{ a }}</RouterLink></template>
            in the WMS. Stock changes only once it is approved there.
          </p>
          <p v-else-if="sheet.missing.length" class="m-0 text-[13px] leading-relaxed text-erp-muted">The warehouse decides in the WMS what to do with the tags not found: an adjustment for approval, or a recount.</p>
          <p v-else class="m-0 text-[13px] leading-relaxed text-erp-muted">Nothing to adjust: stock stays as it is.</p>
        </SideCard>
      </div>
    </div>
  </StockPage>
</template>
