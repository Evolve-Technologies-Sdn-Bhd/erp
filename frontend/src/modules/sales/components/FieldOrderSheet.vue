<script setup lang="ts">
import { computed } from 'vue'
import { formatDate, formatMoney, formatPrice, formatQty } from '@/utils/format'
import type { OrderDetail, OrderLine, ProformaDetail } from '../types'

/**
 * The field sales order printout (1 Dec 2026, after a client's template; picked in Document Types): titled Sales
 * order, or Proforma invoice when the order is sent to be paid (same number and content, plus a disclaimer). The
 * company with the branch's address, a package as one line with its description, gifts and items with their Core
 * descriptions, vouchers as lines below zero, what is paid (verified receipts) and what is left, bank details and two
 * signatures. Amounts are the server's; rows only add up their lines for display.
 */
const props = defineProps<{
  order: OrderDetail
  proforma: boolean
  options: { signature: boolean; discount: boolean }
  /** A Proforma document (deposit request): printed with the order's lines under its own number, date and request. */
  pf?: ProformaDetail | null
}>()

const o = computed(() => props.order)
const pf = computed(() => props.pf ?? null)
const valid = computed(() => (pf.value ? ['SENT', 'PAID', 'USED'].includes(pf.value.status) : ['RELEASED', 'PARTIAL', 'DONE'].includes(o.value.status)))
const name = computed(() => (props.proforma || pf.value ? 'PROFORMA INVOICE' : 'SALES ORDER'))
const title = computed(() => ((pf.value ?? o.value).status === 'CANCELLED' ? `CANCELLED ${name.value}` : valid.value ? name.value : `DRAFT ${name.value}`))
/** What the deposit request still waits for. */
const pfBalance = computed(() => (pf.value ? Math.max(0, Number(pf.value.amount) - Number(pf.value.received)).toFixed(2) : null))
const company = computed(() => o.value.print.company)
/** An address as printed lines: by its line breaks when it has them, else by its commas. */
const lines = (text: string | null | undefined) => (text ?? '').split(text?.includes('\n') ? '\n' : ',').map((s) => s.trim()).filter(Boolean)
const address = computed(() => lines(company.value?.branchAddress || company.value?.address))
const phone = computed(() => company.value?.branchPhone || company.value?.phone)
const email = computed(() => company.value?.branchEmail || company.value?.email)
const deliveryLines = computed(() => [...lines(o.value.deliveryAddress), [o.value.deliveryPostcode, o.value.deliveryState].filter(Boolean).join(' ')].filter(Boolean))
const textOf = (l: OrderLine) => {
  const d = (l.description ?? '').split('\n').map((s) => s.trim()).filter(Boolean)
  return d.length ? d : [l.itemName]
}

type Row = { code: string; sub: string; text: string[]; qty: string; uom: string; price: string; disc: string; total: string }

/** A package once, with its description; its gifts and every other line on their own; vouchers below zero. */
const rows = computed((): Row[] => {
  const out: Row[] = []
  const done = new Set<number>()
  for (const l of o.value.lines) {
    const p = l.package
    if (p && l.lineKind === 'PACKAGE') {
      if (done.has(p.group)) continue
      done.add(p.group)
      const items = o.value.lines.filter((x) => x.package?.group === p.group && x.lineKind === 'PACKAGE')
      out.push({
        code: p.code,
        sub: '',
        text: [p.name.toUpperCase(), ...(p.terms ?? '').split('\n').map((s) => s.trim()).filter(Boolean)],
        qty: formatQty(p.qty ?? '1'),
        uom: p.uomCode,
        price: p.price ? formatMoney(p.price) : '',
        disc: '',
        total: formatMoney(items.reduce((sum, x) => sum + Number(x.grossAmount), 0).toFixed(2)),
      })
      continue
    }
    out.push({
      code: l.itemCode,
      sub: l.lineKind === 'GIFT' ? '(FREE GIFT)' : '',
      text: textOf(l),
      qty: formatQty(l.orderedQty),
      uom: l.uomCode,
      price: formatPrice(l.unitPrice),
      disc: Number(l.discountPct) ? Number(l.discountPct).toFixed(2) : '',
      total: formatMoney(l.grossAmount),
    })
  }
  // Who installs (7 Dec 2026): a line of its own like the client's own sales order (1 JOB, 0.00), after the goods.
  const g = o.value.technicianGroup
  if (g) out.push({ code: g.code, sub: '', text: g.text ? [g.text.toUpperCase()] : [], qty: '1', uom: 'JOB', price: '0.00', disc: '', total: '0.00' })
  for (const v of o.value.vouchers) out.push({ code: v.voucherNo, sub: '', text: [v.description.toUpperCase()], qty: '1', uom: '', price: `-${formatMoney(v.amount)}`, disc: '', total: `-${formatMoney(v.amount)}` })
  return out
})

const t = computed(() => o.value.totals)
const totalBeforeDiscount = computed(() => (Number(t.value.subtotal) - Number(t.value.voucherTotal ?? 0)).toFixed(2))
const paid = computed(() => o.value.payments)
const balance = computed(() => (paid.value ? (Number(paid.value.total) - Number(paid.value.verified)).toFixed(2) : null))
const terms = computed(() => (o.value.creditTermDays ? `${o.value.creditTermDays} Days` : 'Cash'))
const customerLine = computed(() => `${o.value.customer.name.toUpperCase()}${o.value.print.customerPhone ? ` (${o.value.print.customerPhone})` : ''}`)
</script>

<template>
  <!-- Company with the branch's address, and the document -->
  <div class="flex items-start justify-between gap-6">
    <div class="min-w-0 leading-snug">
      <div>
        <span class="text-[14px] font-bold uppercase">{{ company?.legalName ?? o.customer.name }}</span>
        <span v-if="company?.registrationNo" class="text-[9px]"> ({{ company.registrationNo }})</span>
      </div>
      <div v-for="(l, n) in address" :key="n" class="uppercase">{{ l }}</div>
      <div v-if="phone || email">{{ [phone && `Tel: ${phone}`, email && `Email: ${email}`].filter(Boolean).join(' · ') }}</div>
      <div v-if="!company" class="text-erp-muted">Company details come from Configuration › Company.</div>
    </div>
    <div class="w-52 shrink-0">
      <div class="text-[14px] leading-tight font-bold">{{ title }}</div>
      <template v-if="pf">
        <div class="mt-3 font-bold">{{ pf.docNo }}</div>
        <div>{{ formatDate(pf.docDate) }}</div>
        <div>S/O {{ o.docNo }}</div>
        <div v-if="pf.payBy">Pay by {{ formatDate(pf.payBy) }}</div>
      </template>
      <template v-else>
        <div class="mt-3 font-bold">{{ o.docNo }}</div>
        <div>{{ formatDate(o.docDate) }}</div>
        <div>ETD {{ formatDate(o.installation?.preferredDate ?? o.deliveryWantedBy ?? '') }}</div>
      </template>
    </div>
  </div>

  <!-- Who ordered, where it goes, and the order's facts -->
  <div class="mt-5 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_13rem] gap-5 leading-snug">
    <div class="min-w-0">
      <div>Ordered By</div>
      <div class="font-bold">{{ customerLine }}</div>
      <div v-for="(l, n) in lines(o.billingAddress || o.deliveryAddress)" :key="n" class="uppercase">{{ l }}</div>
    </div>
    <div class="min-w-0">
      <div>Delivery To</div>
      <div class="font-bold uppercase">{{ o.customer.name }}</div>
      <div v-for="(l, n) in deliveryLines" :key="n" class="uppercase">{{ l }}</div>
    </div>
    <dl class="m-0 grid grid-cols-[auto_minmax(0,1fr)] content-start gap-x-3 gap-y-0.5">
      <dt>Sales</dt><dd class="m-0 uppercase">{{ o.agent.name }}</dd>
      <dt>P/O #</dt><dd class="m-0">{{ o.customerPoRef ?? '' }}</dd>
      <dt>Terms</dt><dd class="m-0">{{ terms }}</dd>
      <dt>Branch</dt><dd class="m-0">{{ o.print.branchPrefix }}</dd>
      <template v-if="o.fair"><dt>Fair</dt><dd class="m-0 uppercase">{{ o.fair.label }}</dd></template>
    </dl>
  </div>

  <table class="mt-4">
    <thead>
      <tr>
        <th>#</th><th>Item</th><th class="w-full">Description</th><th class="num">Qty</th><th>UOM</th><th class="num">Price (RM)</th>
        <th v-if="options.discount" class="num">Disc (%)</th><th class="num">Total (RM)</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="(r, i) in rows" :key="i">
        <td class="align-top">{{ i + 1 }}</td>
        <td class="max-w-36 align-top whitespace-normal">{{ r.code }}<div v-if="r.sub">{{ r.sub }}</div></td>
        <td class="align-top whitespace-normal">
          <div v-for="(x, n) in r.text" :key="n" class="uppercase">{{ x }}</div>
        </td>
        <td class="num align-top">{{ r.qty }}</td>
        <td class="align-top">{{ r.uom }}</td>
        <td class="num align-top">{{ r.price }}</td>
        <td v-if="options.discount" class="num align-top">{{ r.disc }}</td>
        <td class="num align-top">{{ r.total }}</td>
      </tr>
      <tr v-if="!rows.length"><td :colspan="options.discount ? 8 : 7" class="text-erp-muted">No lines.</td></tr>
    </tbody>
  </table>

  <div class="erp-sheet-foot mt-4 border-y border-erp-text py-1.5">
    <div>Item Count : {{ rows.length }}</div>
    <div v-if="o.vouchers.length">Voucher No : {{ o.vouchers.map((v) => v.voucherNo).join(', ') }}</div>
    <div v-if="pf?.note" class="whitespace-pre-line">Note : {{ pf.note }}</div>
  </div>

  <!-- What is paid, how to pay, and the totals -->
  <div class="erp-sheet-foot mt-3 flex justify-between gap-6 border-b border-erp-text pb-3">
    <div class="min-w-0 leading-snug">
      <div class="font-bold uppercase">{{ o.customer.name }}</div>
      <dl v-if="pf" class="m-0 mt-1 grid w-60 grid-cols-[1fr_auto] gap-x-4">
        <dt class="uppercase">{{ pf.request }} (RM)</dt><dd class="m-0 text-right font-bold tabular-nums">{{ formatMoney(pf.amount) }}</dd>
        <dt>RECEIVED (RM)</dt><dd class="m-0 text-right tabular-nums">{{ formatMoney(pf.received) }}</dd>
        <dt>BALANCE (RM)</dt><dd class="m-0 text-right tabular-nums">{{ formatMoney(pfBalance!) }}</dd>
      </dl>
      <dl v-else-if="paid" class="m-0 mt-1 grid w-60 grid-cols-[1fr_auto] gap-x-4">
        <dt>DEPOSIT (RM)</dt><dd class="m-0 text-right tabular-nums">{{ formatMoney(paid.verified) }}</dd>
        <dt>BALANCE (RM)</dt><dd class="m-0 text-right tabular-nums">{{ formatMoney(balance!) }}</dd>
      </dl>
      <div v-if="company?.paymentNote" class="mt-1 whitespace-pre-line uppercase">{{ company.paymentNote }}</div>
      <template v-if="company?.bankName || company?.bankAccountNo">
        <div>BANK NAME : {{ company.legalName.toUpperCase() }}</div>
        <div>BANK ACCOUNT : {{ [company.bankName, company.bankAccountNo].filter(Boolean).join(' ') }}</div>
        <div>Please make all cheques payable to {{ company.legalName.toUpperCase() }}</div>
      </template>
      <div v-else class="mt-1 text-erp-muted">Bank details: add them in Configuration › Company.</div>
    </div>
    <dl class="m-0 grid w-60 shrink-0 grid-cols-[1fr_auto] content-start gap-y-0.5">
      <dt>Total (RM)</dt><dd class="m-0 text-right tabular-nums">{{ formatMoney(totalBeforeDiscount) }}</dd>
      <dt>Total Discount (RM)</dt><dd class="m-0 text-right tabular-nums">{{ formatMoney(t.discountTotal) }}</dd>
      <template v-for="x in t.taxLines.filter((y) => Number(y.amount))" :key="x.code">
        <dt>{{ x.name }}</dt><dd class="m-0 text-right tabular-nums">{{ formatMoney(x.amount) }}</dd>
      </template>
      <template v-if="Number(t.rounding)">
        <dt>Rounding</dt><dd class="m-0 text-right tabular-nums">{{ formatMoney(t.rounding) }}</dd>
      </template>
      <dt class="font-bold">Net Amount (RM)</dt><dd class="m-0 text-right font-bold tabular-nums">{{ formatMoney(t.total) }}</dd>
    </dl>
  </div>

  <div class="erp-sheet-foot mt-auto pt-8">
    <p v-if="proforma || pf" class="m-0 mb-6 text-[9.5px] text-note-error-text">
      Disclaimer: Signature on this Proforma Invoice is not required and is provided for updated acknowledgement purpose only.
    </p>
    <div v-if="options.signature" class="flex gap-10 pt-8">
      <div class="w-56 border-t border-erp-text pt-1 uppercase">{{ company?.legalName ?? '' }}<br /><span class="normal-case">Authorised Signature</span></div>
      <div class="w-56 border-t border-erp-text pt-1">{{ customerLine }}<br />Authorised Signature</div>
    </div>
  </div>
</template>
