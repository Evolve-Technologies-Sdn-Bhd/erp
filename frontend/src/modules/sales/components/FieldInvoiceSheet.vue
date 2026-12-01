<script setup lang="ts">
import { computed } from 'vue'
import { code128 } from '@/utils/barcode'
import { formatDate, formatMoney, formatPrice, formatQty } from '@/utils/format'
import type { InvoiceDetail, InvoiceLine } from '../types'

/**
 * The field sales invoice (1 Dec 2026, after a client's template; picked in Document Types): the company and its bank
 * details, the number as a barcode, sales and issuing branch, a package priced once with its items numbered under it
 * (1.1, 1.2 …) and each item's description, and a received-by line. Same numbers as the standard invoice: only the
 * look differs. Amounts are the server's; the package line only adds up its items for display.
 */
const props = defineProps<{
  inv: InvoiceDetail
  options: { bank: boolean; delivery: boolean; qr: boolean; signature: boolean }
}>()

const released = computed(() => props.inv.status === 'RELEASED')
const company = computed(() => props.inv.print.company)
/** An address as printed lines: by its line breaks when it has them, else by its commas. */
const lines = (text: string | null | undefined) => (text ?? '').split(text?.includes('\n') ? '\n' : ',').map((s) => s.trim()).filter(Boolean)

const barcode = computed(() => code128(props.inv.docNo))

type Sub = { no: string; code: string; name: string; description: string[]; qty: string; free: boolean }
type Row = { no: string; code: string; name: string; description: string[]; qty: string; price: string; total: string; note: string; subs: Sub[] }

const descriptionOf = (l: InvoiceLine) => (l.description ?? '').split('\n').map((s) => s.trim()).filter(Boolean)
const qtyText = (qty: string, uom: string) => `${formatQty(qty)} ${uom}`

/** Ordinary lines one by one; the lines of one package as one priced row with its items and gift under it. */
const rows = computed((): Row[] => {
  const out: Row[] = []
  const groups = new Map<number, InvoiceLine[]>()
  for (const l of props.inv.lines) {
    if (l.package) {
      const g = groups.get(l.package.group)
      if (g) {
        g.push(l)
        continue
      }
      groups.set(l.package.group, [l])
      out.push({ no: '', code: `#pkg:${l.package.group}`, name: '', description: [], qty: '', price: '', total: '', note: '', subs: [] })
      continue
    }
    out.push({
      no: '',
      code: l.itemCode,
      name: l.itemName,
      description: descriptionOf(l),
      qty: qtyText(l.qty, l.uomCode),
      price: formatPrice(l.unitPrice),
      total: formatMoney(l.amount),
      note: Number(l.discountPct) ? `less ${Number(l.discountPct)}% discount` : '',
      subs: [],
    })
  }
  return out.map((r, i) => {
    const no = String(i + 1)
    const group = r.code.startsWith('#pkg:') ? groups.get(Number(r.code.slice(5)))! : null
    if (!group) return { ...r, no }
    const pkg = group[0]!.package!
    const first = group.find((l) => l.package!.kind === 'PACKAGE') ?? group[0]!
    const sets = first.package!.perSet && Number(first.package!.perSet) ? Number(first.qty) / Number(first.package!.perSet) : Number(first.qty)
    const total = group.reduce((sum, l) => sum + Number(l.amount), 0)
    return {
      no,
      code: pkg.code,
      name: pkg.name,
      description: [],
      qty: `${formatQty(String(sets))} ${pkg.uomCode}`,
      price: sets ? formatMoney((total / sets).toFixed(2)) : '',
      total: formatMoney(total.toFixed(2)),
      note: '',
      subs: group.map((l, n) => ({
        no: `${no}.${n + 1}`,
        code: l.itemCode,
        name: l.itemName,
        description: descriptionOf(l),
        qty: qtyText(l.qty, l.uomCode),
        free: l.package!.kind === 'GIFT',
      })),
    }
  })
})
const itemCount = computed(() => rows.value.reduce((n, r) => n + 1 + r.subs.length, 0))

const totals = computed(() => {
  const t = props.inv.totals
  return [
    { label: 'Total', value: formatMoney(t.subtotal) },
    ...(Number(t.discountTotal) ? [{ label: 'Discount', value: `− ${formatMoney(t.discountTotal)}` }] : []),
    ...(Number(t.voucherTotal) ? [{ label: 'Vouchers', value: `− ${formatMoney(t.voucherTotal!)}` }] : []),
    ...t.taxLines.filter((x) => Number(x.amount)).map((x) => ({ label: x.name, value: formatMoney(x.amount) })),
    { label: 'Rounding', value: Number(t.rounding) ? formatMoney(t.rounding) : '-' },
  ]
})
</script>

<template>
  <!-- Company, and the invoice with its number as a barcode -->
  <div class="flex items-start justify-between gap-6">
    <div class="min-w-0 leading-snug">
      <div class="text-[15px] font-bold uppercase">{{ company?.legalName ?? inv.print.companyName }}</div>
      <div v-if="company?.registrationNo">({{ company.registrationNo }})</div>
      <div v-for="(l, n) in lines(company?.branchAddress || company?.address)" :key="n" class="uppercase">{{ l }}</div>
      <div v-if="company?.branchPhone || company?.phone">Tel: {{ company.branchPhone || company.phone }}</div>
      <div v-if="company?.branchEmail || company?.email">email: {{ company.branchEmail || company.email }}</div>
      <div v-if="company?.salesTaxNo">SST no: {{ company.salesTaxNo }}</div>
      <div v-if="!company" class="text-erp-muted">Company details come from Configuration › Company.</div>
    </div>
    <div class="w-60 shrink-0">
      <div class="flex items-start justify-between">
        <div class="text-[17px] leading-tight font-bold">{{ released ? 'INVOICE' : 'DRAFT INVOICE' }}</div>
        <div class="text-right text-[9px]">Page 1/1<br />{{ released ? 'RELEASED' : 'NOT VALID UNTIL RELEASED' }}</div>
      </div>
      <div class="text-[13px] font-bold">{{ inv.docNo }}</div>
      <div class="font-bold">{{ formatDate(inv.docDate) }}</div>
      <svg v-if="barcode" class="mt-1 block h-9 w-full" :viewBox="`0 0 ${barcode.width} 40`" preserveAspectRatio="none" role="img" :aria-label="`Barcode ${inv.docNo}`">
        <rect v-for="([x, w], n) in barcode.bars" :key="n" :x="x" y="0" :width="w" height="40" fill="currentColor" />
      </svg>
      <dl class="m-0 mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2">
        <dt>Due</dt><dd class="m-0 font-bold">: {{ formatDate(inv.dueDate ?? '') || '—' }}</dd>
        <dt>Terms</dt><dd class="m-0">: {{ inv.creditTermDays ? `${inv.creditTermDays} day(s)` : 'Cash' }}</dd>
        <dt>Sales</dt><dd class="m-0 uppercase">: {{ inv.agent.name }}</dd>
      </dl>
    </div>
  </div>

  <!-- Customer -->
  <div class="mt-5 grid grid-cols-2 gap-6 leading-snug">
    <div class="min-w-0">
      <div>Invoiced To [{{ inv.customer.code }}]</div>
      <div class="font-bold uppercase">{{ inv.customer.name }}</div>
      <div v-for="(l, n) in lines(inv.billTo).slice(1)" :key="n" class="uppercase">{{ l }}</div>
      <div v-if="inv.print.customerPhone">{{ inv.print.customerPhone }}</div>
    </div>
    <div v-if="options.delivery" class="min-w-0">
      <div>Delivered To</div>
      <div class="font-bold uppercase">{{ inv.customer.name }}</div>
      <div v-for="(l, n) in lines(inv.customer.deliveryAddress)" :key="n" class="uppercase">{{ l }}</div>
    </div>
  </div>

  <div class="mt-3 flex flex-wrap gap-x-6 border-y border-erp-text py-1">
    <span>Sales Branch : {{ inv.print.salesBranch.prefix }}</span>
    <span>Issuing Branch : {{ inv.print.issuingBranch.name }} [{{ inv.print.issuingBranch.prefix }}]</span>
    <span v-if="inv.order">S/O# : {{ inv.order.no }}</span>
    <span v-if="inv.deliveries.length">D/O# : {{ inv.deliveries.map((d) => d.no).join(', ') }}</span>
    <span v-if="inv.customerPoRef">Your PO : {{ inv.customerPoRef }}</span>
  </div>

  <!-- Lines: a package once, its items numbered under it -->
  <table class="mt-2">
    <thead>
      <tr><th>#</th><th class="w-full">Item Code/Model</th><th>Qty UOM</th><th class="num">Price</th><th class="num">Total</th></tr>
    </thead>
    <tbody>
      <template v-for="r in rows" :key="r.no">
        <tr>
          <td class="align-top">{{ r.no }}</td>
          <td class="align-top whitespace-normal">
            <div class="font-bold">{{ r.code }}</div>
            <div class="uppercase">{{ r.name }}</div>
            <div v-for="(d, n) in r.description" :key="n" class="text-[9.5px] uppercase">{{ d }}</div>
            <div v-if="r.note" class="text-erp-subtle">{{ r.note }}</div>
          </td>
          <td class="align-top whitespace-nowrap">{{ r.qty }}</td>
          <td class="num align-top">{{ r.price }}</td>
          <td class="num align-top">{{ r.total }}</td>
        </tr>
        <tr v-for="s in r.subs" :key="s.no" class="fi-sub">
          <td class="align-top">{{ s.no }}</td>
          <td class="align-top whitespace-normal">
            <div class="uppercase">{{ s.code }} [{{ s.name }}]</div>
            <div v-for="(d, n) in s.description" :key="n" class="text-[9.5px] uppercase">{{ d }}</div>
          </td>
          <td class="align-top whitespace-nowrap">{{ s.qty }}</td>
          <td class="num align-top">{{ s.free ? 'Free' : '' }}</td>
          <td />
        </tr>
      </template>
      <tr v-if="!rows.length"><td colspan="5" class="text-erp-muted">No lines.</td></tr>
    </tbody>
  </table>

  <div class="erp-sheet-foot mt-4 flex justify-between border-y border-erp-text py-1">
    <span>Item Count: {{ itemCount }} &nbsp;&nbsp; Currency: {{ inv.currency || 'MYR' }}</span>
    <span class="font-bold tabular-nums">{{ formatMoney(inv.totals.subtotal) }}</span>
  </div>

  <!-- Payment and totals -->
  <div class="erp-sheet-foot mt-3 flex justify-between gap-6">
    <div class="min-w-0 leading-snug">
      <div>Inv # : {{ inv.docNo }}</div>
      <div class="uppercase">{{ inv.customer.name }}</div>
      <template v-if="options.bank">
        <template v-if="company?.bankName || company?.bankAccountNo">
          <div class="mt-1">All payments should be made payable to {{ company.legalName.toUpperCase() }}</div>
          <div>Bank : {{ company.bankName ?? '—' }} &nbsp; A/C # : {{ company.bankAccountNo ?? '—' }}</div>
        </template>
        <div v-else class="mt-1 text-erp-muted">Bank details: add them in Configuration › Company.</div>
        <div v-if="company?.paymentNote" class="mt-2 whitespace-pre-line uppercase">{{ company.paymentNote }}</div>
      </template>
      <div class="mt-2 text-erp-subtle">{{ inv.print.amountInWords }}</div>
    </div>
    <dl class="m-0 grid w-56 shrink-0 grid-cols-[1fr_auto] content-start gap-y-0.5 border border-erp-text px-2 py-1.5">
      <template v-for="t in totals" :key="t.label">
        <dt>{{ t.label }}</dt>
        <dd class="m-0 text-right tabular-nums">{{ t.value }}</dd>
      </template>
      <dt class="text-[12px] font-bold">Net Amount</dt>
      <dd class="m-0 text-right text-[12px] font-bold tabular-nums">{{ formatMoney(inv.totals.total) }}</dd>
    </dl>
  </div>

  <!-- Signatures and the e-Invoice QR -->
  <div class="erp-sheet-foot mt-auto flex items-end justify-between gap-6 pt-10">
    <div v-if="options.signature" class="w-48 border-t border-erp-text pt-1 uppercase">
      {{ company?.legalName ?? inv.print.companyName }}<br /><span class="normal-case">Authorised Signature</span>
    </div>
    <div v-if="options.signature" class="w-48">
      <div class="pb-8 text-center">Goods Received In Good Order &amp; Condition</div>
      <div class="border-t border-erp-text pt-1">Received By</div>
    </div>
    <div v-if="options.qr" class="flex flex-col items-center gap-1">
      <span class="text-[9px]">Scan QR for e-Inv</span>
      <div class="flex h-[78px] w-[78px] items-center justify-center border border-dashed border-erp-input px-1 text-center text-[8px] text-erp-muted">After LHDN validation</div>
    </div>
  </div>
</template>

<style scoped>
.fi-sub td {
  border-top: 0;
}
</style>
