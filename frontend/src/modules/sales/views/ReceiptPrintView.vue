<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import PrintPreview from '@/components/erp/PrintPreview.vue'
import { formatDate, formatMoney } from '@/utils/format'
import { salesReceiptsApi } from '../api/sales'
import type { ReceiptDetail } from '../types'

/**
 * S36 · Official receipt printout (1 Dec 2026, after a client's template): the company with the branch's address, who
 * paid, who issued it, how it was paid, and the sales order it pays with what that order still owes. It prints from the
 * moment it is recorded, marked as not valid until Account verifies it.
 */
const route = useRoute()
const r = ref<ReceiptDetail | null>(null)
onMounted(async () => {
  r.value = await salesReceiptsApi.get(String(route.params.id))
})

const company = computed(() => r.value?.print.company ?? null)
/** An address as printed lines: by its line breaks when it has them, else by its commas. */
const lines = (text: string | null | undefined) => (text ?? '').split(text?.includes('\n') ? '\n' : ',').map((s) => s.trim()).filter(Boolean)
const address = computed(() => lines(company.value?.branchAddress || company.value?.address))

/** Not a receipt yet until Account verifies it; sent back or cancelled ones say so. */
const mark = computed(() => {
  const s = r.value?.status
  if (s === 'VERIFIED') return ''
  if (s === 'CANCELLED') return 'CANCELLED · NOT VALID'
  if (s === 'RETURNED') return 'SENT BACK BY ACCOUNT · NOT VALID'
  return 'NOT VERIFIED · NOT VALID AS A RECEIPT YET'
})
/** How it was paid, and into which of the company's accounts for money that went to the bank. */
const paidBy = computed(() => {
  const x = r.value
  if (!x) return ''
  const bank = [company.value?.bankName, company.value?.bankAccountNo].filter(Boolean).join(' ')
  return ['TRANSFER', 'CASH'].includes(x.method) && bank ? `${x.methodLabel} - ${bank}` : x.methodLabel
})
const issued = computed(() => (r.value ? r.value.recordedAt.slice(0, 10) : ''))
</script>

<template>
  <PrintPreview
    module="sales"
    :back-to="`/sales/receipts/${route.params.id}`"
    :back-label="r?.docNo ?? 'receipt'"
    :heading="`Print preview · ${r?.docNo ?? ''} · ${r?.customerName ?? ''}`"
    :footer="`${r?.docNo ?? ''} · This is a computer-generated official receipt.`"
    :file-title="r ? `${r.docNo} · ${r.customerName}` : 'Print preview'"
    :ready="!!r"
  >
    <template #options>
      <p v-if="r && mark" class="m-0 rounded-[10px] border border-note-warn-border bg-note-warn-bg px-3 py-2.5 text-note-warn-text">
        {{ r.docNo }} is {{ r.statusLabel.toLowerCase() }}, so it prints marked as not valid.
      </p>
      <p class="m-0 text-xs text-erp-muted">Balance is what the sales order still owes after this receipt and the verified ones.</p>
    </template>

    <template v-if="r">
      <!-- Company and the receipt -->
      <div class="flex items-start justify-between gap-6">
        <div class="min-w-0 leading-snug">
          <div>
            <span class="text-[15px] font-bold uppercase">{{ company?.legalName ?? '' }}</span>
            <span v-if="company?.registrationNo" class="text-[9px]"> ({{ company.registrationNo }})</span>
          </div>
          <div v-for="(l, n) in address" :key="n" class="uppercase">{{ l }}</div>
          <div v-if="!company" class="text-erp-muted">Company details come from Configuration › Company.</div>
        </div>
        <div class="w-56 shrink-0">
          <div class="text-[16px] leading-tight font-bold">OFFICIAL RECEIPT</div>
          <div class="mt-2 font-bold">{{ r.docNo }}</div>
          <div>{{ formatDate(issued) }}</div>
          <div v-if="mark" class="mt-1 text-[9.5px] font-bold text-note-error-text">{{ mark }}</div>
        </div>
      </div>

      <!-- Who paid, and the receipt's facts -->
      <div class="mt-8 grid grid-cols-[minmax(0,1fr)_17rem] gap-6 leading-snug">
        <div class="min-w-0">
          <div class="text-erp-subtle">Received from</div>
          <div class="mt-1 text-[12px] font-bold uppercase">{{ r.customerName }}</div>
          <div class="mt-1 text-[12px] uppercase">{{ lines(r.print.customerAddress).join(' ') }}</div>
        </div>
        <dl class="m-0 grid grid-cols-[auto_auto_minmax(0,1fr)] content-start gap-x-2 gap-y-1.5">
          <dt class="text-erp-subtle">Issued by</dt><dd class="m-0">:</dd><dd class="m-0 uppercase">{{ r.recordedByName ?? '' }}</dd>
          <dt class="text-erp-subtle">Salesman</dt><dd class="m-0">:</dd><dd class="m-0 uppercase">{{ r.print.agent?.code ?? '' }}</dd>
          <dt class="text-erp-subtle">Ref #</dt><dd class="m-0">:</dd><dd class="m-0 break-all">{{ r.payerRef ?? '' }}</dd>
          <dt class="text-erp-subtle">Payment Methods</dt><dd class="m-0">:</dd><dd class="m-0">{{ paidBy }}</dd>
          <template v-if="r.method === 'CHEQUE'">
            <dt class="text-erp-subtle">Cheque No</dt><dd class="m-0">:</dd><dd class="m-0">{{ r.payerRef ?? '' }}</dd>
          </template>
          <dt class="text-erp-subtle">Payment</dt><dd class="m-0">:</dd><dd class="m-0">{{ r.kindLabel }}</dd>
        </dl>
      </div>

      <!-- The document it pays -->
      <div class="mt-6 border-t border-erp-text pt-1 text-erp-subtle">Being payment received and contra of following documents</div>
      <table class="mt-2">
        <thead>
          <tr><th class="whitespace-nowrap">Doc #</th><th class="w-full">Actual Receiving Date</th><th class="num">Doc Amount (MYR)</th><th class="num">Amount Offset (MYR)</th><th class="num">Balance (MYR)</th></tr>
        </thead>
        <tbody>
          <tr>
            <td class="whitespace-nowrap">{{ r.salesOrderNo }}</td>
            <td>{{ formatDate(r.docDate) }}</td>
            <td class="num">{{ r.order ? formatMoney(r.order.total) : '' }}</td>
            <td class="num">{{ formatMoney(r.amount) }}</td>
            <td class="num">{{ formatMoney(r.print.balanceAfter) }}</td>
          </tr>
        </tbody>
      </table>
      <dl class="erp-sheet-foot m-0 mt-4 ml-auto grid w-72 grid-cols-[1fr_auto] gap-y-1">
        <dt class="border-t border-erp-text pt-1 font-bold">Total : MYR</dt>
        <dd class="m-0 border-t border-erp-text pt-1 text-right font-bold tabular-nums">{{ formatMoney(r.amount) }}</dd>
        <dt>Receipt Amount : MYR</dt>
        <dd class="m-0 text-right tabular-nums">{{ formatMoney(r.amount) }}</dd>
      </dl>
      <div v-if="r.note" class="erp-sheet-foot mt-4 whitespace-pre-line"><span class="text-erp-subtle">Note: </span>{{ r.note }}</div>
      <div v-if="r.status === 'VERIFIED'" class="erp-sheet-foot mt-4 text-erp-subtle">
        Verified{{ r.verifiedByName ? ` by ${r.verifiedByName}` : '' }}{{ r.verifiedAt ? ` on ${formatDate(r.verifiedAt.slice(0, 10))}` : '' }}{{ r.verifiedRef ? ` · bank ref ${r.verifiedRef}` : '' }}
      </div>
    </template>
  </PrintPreview>
</template>
