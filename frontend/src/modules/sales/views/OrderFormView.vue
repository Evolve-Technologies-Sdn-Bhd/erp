<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import DatePicker from 'primevue/datepicker'
import Menu from 'primevue/menu'
import { useConfirm } from 'primevue/useconfirm'
import { useToast } from 'primevue/usetoast'
import { ChevronDown, Gift, Lock, MessageCircle, Plus, Ticket, X } from '@lucide/vue'
import { ApiError } from '@/api/http'
import ActivityList from '@/components/erp/ActivityList.vue'
import FormField from '@/components/erp/FormField.vue'
import LinkedDocs from '@/components/erp/LinkedDocs.vue'
import MasterDataPicker from '@/components/erp/MasterDataPicker.vue'
import MoneyText from '@/components/erp/MoneyText.vue'
import NoticeBanner from '@/components/erp/NoticeBanner.vue'
import PageHeader from '@/components/erp/PageHeader.vue'
import SideCard from '@/components/erp/SideCard.vue'
import StatusChip from '@/components/erp/StatusChip.vue'
import { notifyApprovalsChanged } from '@/composables/useApprovalsCount'
import { usePageCrumb } from '@/composables/usePageCrumb'
import { roleLabel, useSession } from '@/composables/useSession'
import { formatDate, formatDateTime, formatMoney, formatPrice, formatQty, formatRm } from '@/utils/format'
import { MY_STATES, postcodeError } from '@/utils/address'
import { isPositiveDecimal, previewSaleLine, sumMoney } from '@/utils/money'
import { salesDeliveriesApi, salesLookupsApi, salesOrdersApi, salesProformasApi } from '../api/sales'
import ItemPickerDialog from '../components/ItemPickerDialog.vue'
import NewCustomerDialog from '../components/NewCustomerDialog.vue'
import PackagePickerDialog from '../components/PackagePickerDialog.vue'
import ReasonDialog from '../components/ReasonDialog.vue'
import ReceiptDialog from '../components/ReceiptDialog.vue'
import { PAYMENT_GROUP, RECEIPT_GROUP } from './receipts'
import { salesFlow } from '../flow'
import { docRoute } from '../routes'
import type { CustomerOption, DeclinedEvent, InstallOption, JobCategoryOption, OrderAction, SiteType, OrderDetail, OrderLine, PackageEventOption, PackageOption, ReceiptDetail, SaleItemOption, SalesTypeChip, FairOption, VoucherKind, VoucherOption } from '../types'

/** S11 · Sales order (SalesOrderForm.html) and S12 · Credit check failed (CreditApproval.html). */
const route = useRoute()
const router = useRouter()
const toast = useToast()
const confirm = useConfirm()
const setCrumb = usePageCrumb()
const { today, user, can: canDo } = useSession()

const id = computed(() => String(route.params.id))
const isNew = computed(() => id.value === 'new')

const order = ref<OrderDetail | null>(null)
const loading = ref(true)
const saving = ref(false)
const errors = ref<Record<string, string>>({})
const pickerOpen = ref(false)
const reason = ref('')
const reasonError = ref('')
// ── Revisions (phase 5): a released order back in draft under the same number ──
const reviseOpen = ref(false)
const shownRevision = ref<number | null>(null)
const transferMenu = ref<InstanceType<typeof Menu> | null>(null)

// ── Form state ───────────────────────────────────────────────────────────────
interface LineItem {
  code: string
  name: string
  uomCode: string
  taxCode: string
  taxName: string
  taxRate: string
  listPrice: string | null
}
interface EditLine {
  kind: 'item'
  key: number
  item: LineItem
  qty: string
  unitPrice: string
  discountPct: string
}
/** A package on the order (phase 5): sets and the chosen gift. Core prices it; the form only previews. */
interface EditPackage {
  kind: 'package'
  key: number
  code: string
  name: string
  uomCode: string
  price: string
  taxCode: string
  taxName: string
  taxRate: string
  giftRule: PackageOption['giftRule']
  /** Customer chooses: how many different gifts (7 Dec 2026). */
  giftChoose: number
  /** Items per set, with the unit price the package gives them. */
  items: { itemCode: string; itemName: string; qty: string; uomCode: string; unitPrice: string }[]
  gifts: PackageOption['gifts']
  qty: string
  /** The gifts chosen, all different. */
  giftItemCodes: string[]
  /** Gift events that add their gifts with this package (7 Dec 2026), and the ones the customer does not take. */
  events: PackageEventOption[]
  declined: DeclinedEvent[]
}
type FormLine = EditLine | EditPackage
/** A voucher the agent typed (phase 5): it lowers the amount taxed, so the server prices its tax. */
interface EditVoucher {
  key: number
  voucherNo: string
  description: string
  amount: string
  taxCode: string | null
  invoiceNo: string | null
  /** A voucher or a cash rebate (3 Dec 2026), and the package it comes off when it is for packages */
  kind: VoucherKind
  packageCode: string | null
}
let nextKey = 1
/** Morning or afternoon for a preferred installation date (3 Dec 2026): 12 noon divides them. */
const PERIOD_OPTIONS = [
  { value: '', label: 'Any time' },
  { value: 'MORNING', label: 'Morning' },
  { value: 'AFTERNOON', label: 'Afternoon' },
] as const
const PERIOD_LABEL: Record<string, string> = { MORNING: 'Morning', AFTERNOON: 'Afternoon' }
const form = reactive({
  customer: null as CustomerOption | null,
  contactName: '',
  docDate: '',
  deliveryWantedBy: '',
  customerPoRef: '',
  project: '',
  deliveryAddress: '',
  deliveryPostcode: '',
  deliveryState: '',
  installOption: 'INSTALLATION' as InstallOption,
  installDate: '',
  installDate2: '',
  installPeriod: '',
  installPeriod2: '',
  deliveryArea: '',
  salesTypeCode: '',
  fairEventCode: '',
  /** Gifts on the order amount the customer does not take, with why (8 Dec 2026). */
  declinedAmount: [] as { code: string; name: string; reason: string }[],
  siteType: '',
  jobCategory: '',
  technicianGroup: '',
  contactPhone: '',
  billingName: '',
  billingAddress: '',
  paymentMode: '',
  paymentMethod: '',
  lines: [] as FormLine[],
  vouchers: [] as EditVoucher[],
})
const pad = (n: number) => String(n).padStart(2, '0')
const isoToDate = (iso: string) => (iso ? new Date(`${iso}T00:00:00`) : null)
const dateToIso = (value: unknown) => (value instanceof Date ? `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}` : '')
const trimPrice = (v: string) => v.replace(/(\.\d\d)00$/, '$1')

const saved = ref('')
// ── Installation (phase 5): asked when the company turns it on in Sales Flow (S34) ──
const INSTALL_OPTIONS: { value: InstallOption; label: string }[] = [
  { value: 'INSTALLATION', label: 'Installation' },
  { value: 'DELIVERY', label: 'Delivery only' },
  { value: 'COLLECT', label: 'Collect' },
]
const SITE_TYPES: { value: SiteType; label: string }[] = [
  { value: 'LANDED', label: 'Landed house' },
  { value: 'CONDO', label: 'Condo / apartment' },
  { value: 'COMMERCIAL', label: 'Shop / office' },
]
/** A new order follows the switch; a saved one shows what it was saved with. */
const askInstallation = computed(() => (order.value ? order.value.installation.asked || order.value.installation.option !== null : salesFlow.value.askInstallation))
const installHint = computed(() => {
  const i = order.value?.installation
  if (form.installOption !== 'INSTALLATION') return 'No installation job. Delivery or collection is arranged as usual.'
  if (i?.afterStock) return 'Some items are short: the office arranges installation when stock arrives.'
  return 'The office books the installer and slot. Needed to release when every item is in stock.'
})

const snapshot = () =>
  JSON.stringify({
    ...form,
    lines: form.lines.map((l) => (l.kind === 'package' ? { pkg: l.code, qty: l.qty, gift: l.giftItemCodes, declined: l.declined } : { code: l.item.code, qty: l.qty, unitPrice: l.unitPrice, discountPct: l.discountPct })),
    vouchers: form.vouchers.map((v) => ({ no: v.voucherNo, amount: v.amount, description: v.description, taxCode: v.taxCode, kind: v.kind, pkg: v.packageCode })),
  })
const dirty = computed(() => snapshot() !== saved.value)

const can = (action: OrderAction) => (isNew.value ? action === 'edit' : Boolean(order.value?.allowedActions.includes(action)))
const editable = computed(() => isNew.value || can('edit'))

function fillForm(o: OrderDetail | null) {
  if (o) {
    form.customer = { code: o.customer.code, name: o.customer.name, branchCode: o.branch.code, contactName: o.contactName, deliveryAddress: o.deliveryAddress, creditTermDays: o.creditTermDays, priceListCode: o.priceList.code, creditLimit: null, defaultAgentCode: null }
    form.contactName = o.contactName ?? ''
    form.docDate = o.docDate
    form.deliveryWantedBy = o.deliveryWantedBy ?? ''
    form.customerPoRef = o.customerPoRef ?? ''
    form.project = o.project ?? ''
    form.deliveryAddress = o.deliveryAddress ?? ''
    form.deliveryPostcode = o.deliveryPostcode ?? ''
    form.deliveryState = o.deliveryState ?? ''
    form.installOption = o.installation.option ?? 'INSTALLATION'
    form.installDate = o.installation.preferredDate ?? ''
    form.installDate2 = o.installDate2 ?? ''
    form.installPeriod = o.installPeriod ?? ''
    form.installPeriod2 = o.installPeriod2 ?? ''
    form.deliveryArea = o.deliveryArea ?? ''
    form.salesTypeCode = o.salesTypeCode ?? ''
    form.fairEventCode = o.fair?.code ?? ''
    form.declinedAmount = (o.amountGifts?.declined ?? []).map((d) => ({ ...d }))
    form.siteType = o.installation.siteType ?? ''
    form.jobCategory = o.installation.jobCategory ?? ''
    form.technicianGroup = o.technicianGroup?.code ?? ''
    form.contactPhone = o.contactPhone ?? ''
    form.billingName = o.billingName ?? ''
    form.billingAddress = o.billingAddress ?? ''
    form.paymentMode = o.paymentMode ?? ''
    form.paymentMethod = o.paymentMethod ?? ''
    form.lines = toFormLines(o.lines)
    form.vouchers = o.vouchers.map((v) => ({ key: nextKey++, voucherNo: v.voucherNo, description: v.description, amount: v.amount, taxCode: v.taxCode, invoiceNo: v.invoiceNo ?? null, kind: v.kind ?? 'VOUCHER', packageCode: v.packageCode ?? null }))
  } else {
    form.customer = null
    form.contactName = ''
    form.docDate = today.value
    form.deliveryWantedBy = ''
    form.customerPoRef = ''
    form.project = ''
    form.deliveryAddress = ''
    form.deliveryPostcode = ''
    form.deliveryState = ''
    form.installOption = 'INSTALLATION'
    form.installDate = ''
    form.installDate2 = ''
    form.installPeriod = ''
    form.installPeriod2 = ''
    form.deliveryArea = ''
    form.salesTypeCode = ''
    form.fairEventCode = ''
    form.declinedAmount = []
    form.siteType = ''
    form.jobCategory = ''
    form.technicianGroup = ''
    form.contactPhone = ''
    form.billingName = ''
    form.billingAddress = ''
    form.paymentMode = ''
    form.paymentMethod = ''
    form.lines = []
    form.vouchers = []
  }
  saved.value = snapshot()
  errors.value = {}
}

const plainQty = (v: string) => formatQty(v).replace(/,/g, '')
/** The order's lines as the form edits them: each package's lines become one package line again. */
function toFormLines(lines: OrderLine[]): FormLine[] {
  const out: FormLine[] = []
  const seen = new Set<number>()
  for (const l of lines) {
    // A gift on the order amount (8 Dec 2026) is not keyed: the server gives it on save.
    if (!l.package && l.lineKind === 'GIFT') continue
    if (!l.package) {
      out.push({
        kind: 'item',
        key: nextKey++,
        item: { code: l.itemCode, name: l.itemName, uomCode: l.uomCode, taxCode: l.taxCode, taxName: l.taxName, taxRate: l.taxRate, listPrice: l.listPrice },
        qty: plainQty(l.orderedQty),
        unitPrice: trimPrice(l.unitPrice),
        discountPct: Number(l.discountPct) ? l.discountPct.replace(/\.?0+$/, '') : '',
      })
      continue
    }
    const p = l.package
    if (seen.has(p.group)) continue
    seen.add(p.group)
    const own = lines.filter((x) => x.package?.group === p.group)
    const sets = plainQty(p.qty)
    const perSet = (qty: string) => plainQty((Number(qty) / Number(sets)).toFixed(4))
    const giftLines = own.filter((x) => x.lineKind === 'GIFT' && !x.giftEvent)
    // Event gifts on the order, and the ones the customer did not take (7 Dec 2026); Core's events refresh them below.
    const eventLines = own.filter((x) => x.lineKind === 'GIFT' && x.giftEvent)
    const events: PackageEventOption[] = [...new Map(eventLines.map((x) => [x.giftEvent!.code, x.giftEvent!.name])).entries()].map(([code, name]) => ({
      code,
      name,
      runsUntil: null,
      gifts: eventLines.filter((x) => x.giftEvent!.code === code).map((x) => ({ itemCode: x.itemCode, itemName: x.itemName, qty: perSet(x.orderedQty), uomCode: x.uomCode })),
    }))
    const declined = p.declinedEvents ?? []
    for (const d of declined) if (!events.some((e) => e.code === d.code)) events.push({ code: d.code, name: d.name, runsUntil: null, gifts: [] })
    out.push({
      kind: 'package',
      key: nextKey++,
      code: p.code,
      name: p.name,
      uomCode: p.uomCode,
      price: p.price,
      taxCode: l.taxCode,
      taxName: l.taxName,
      taxRate: l.taxRate,
      giftRule: giftLines.length ? 'CHOOSE_ONE' : 'NONE',
      giftChoose: Math.max(1, giftLines.length),
      items: own.filter((x) => x.lineKind === 'PACKAGE').map((x) => ({ itemCode: x.itemCode, itemName: x.itemName, qty: perSet(x.orderedQty), uomCode: x.uomCode, unitPrice: x.unitPrice })),
      gifts: giftLines.map((g) => ({ itemCode: g.itemCode, itemName: g.itemName, qty: perSet(g.orderedQty), uomCode: g.uomCode })),
      qty: sets,
      giftItemCodes: giftLines.map((g) => g.itemCode),
      events,
      declined: declined.map((d) => ({ ...d })),
    })
  }
  return out
}

async function load() {
  loading.value = true
  try {
    order.value = isNew.value ? null : await salesOrdersApi.get(id.value)
    fillForm(order.value)
    setCrumb(order.value?.docNo ?? 'New sales order')
  } finally {
    loading.value = false
  }
  if (editable.value) void loadPackageChoices()
}
onMounted(load)

/** Job categories from Service (phase 5): those that suit the site picked, as the Planning Board will book them. */
const categories = ref<JobCategoryOption[]>([])
onMounted(async () => (categories.value = (await salesLookupsApi.jobCategories()).items))

/*
 * Field sales order form (1 Dec 2026, Sales Flow): the order date is the day the order is keyed, Delivery area instead of
 * Delivery wanted by, no Project, payment status as the customer says it, and a second preferred date. Sales Types are
 * asked once the company keeps any.
 */
const fieldForm = computed(() => (order.value ? order.value.fieldOrderForm : salesFlow.value.fieldOrderForm))
const areas = ref<string[]>([])
const salesTypes = ref<SalesTypeChip[]>([])
onMounted(async () => {
  const [a, t] = await Promise.all([salesLookupsApi.areas().catch(() => ({ items: [] as string[] })), salesLookupsApi.salesTypes().catch(() => ({ items: [] as SalesTypeChip[] }))])
  areas.value = a.items
  salesTypes.value = t.items
})
/** The types to pick from, with the order's own even when the company no longer uses it. */
const typeOptions = computed(() => {
  const own = order.value?.salesType
  return own && !salesTypes.value.some((t) => t.code === own.code) ? [own, ...salesTypes.value] : salesTypes.value
})
const showSalesType = computed(() => typeOptions.value.length > 0)
/** Fairs (7 Dec 2026): a type that picks the fair lists the gift events open on the order's date, until their valid date. */
const asksFair = computed(() => Boolean(salesTypes.value.find((t) => t.code === form.salesTypeCode)?.asksFair))
/**
 * Which package events give on this order (8 Dec 2026): a company with no Fair type gives them all; a Fair order gets
 * the fair it picked and the all-orders events; the other orders their own and the all-orders events.
 */
function eventShown(e: PackageEventOption) {
  if (!e.appliesTo || !salesTypes.value.some((t) => t.asksFair) || e.appliesTo === 'ALL') return true
  return asksFair.value ? e.appliesTo === 'FAIR' && e.code === form.fairEventCode : e.appliesTo === 'OTHER'
}
/** Gifts on the order amount (8 Dec 2026): the free lines the server gave, and the customer's answer to each. */
const amountGiftLines = computed(() => (order.value?.lines ?? []).filter((l) => !l.package && l.lineKind === 'GIFT' && l.giftEvent))
const amountGiftEvents = computed(() => {
  const given = order.value?.amountGifts?.given ?? []
  const declined = form.declinedAmount.filter((d) => !given.some((g) => g.code === d.code)).map((d) => ({ code: d.code, name: d.name }))
  return [...given, ...declined]
})
const amountDeclined = (code: string) => form.declinedAmount.find((d) => d.code === code) ?? null
function declineAmountGift(e: { code: string; name: string }) {
  if (!amountDeclined(e.code)) form.declinedAmount.push({ code: e.code, name: e.name, reason: '' })
}
function takeAmountGift(code: string) {
  form.declinedAmount = form.declinedAmount.filter((d) => d.code !== code)
}
const fairs = ref<FairOption[]>([])
/** Who installs (7 Dec 2026): Core's technician groups; once the company keeps any, an installation needs one. */
const technicianGroups = ref<{ code: string; description: string | null; kind?: string }[]>([])
onMounted(async () => (technicianGroups.value = (await salesLookupsApi.technicianGroups().catch(() => ({ items: [] }))).items))
/**
 * Technician groups by option (28 Dec 2026, the flow agreed with the client): only an order with a package asks, and it
 * lists the groups for its option (Installation, Delivery only or Collect / Cash and Carry). Items alone ask none.
 */
const hasPackage = computed(() => form.lines.some((l) => l.kind === 'package'))
const groupChoices = computed(() => technicianGroups.value.filter((g) => (g.kind || 'INSTALLATION') === form.installOption))
/** The order's own group when Core no longer lists it as active (made inactive since): it may stay, as the server allows. */
const keptGroup = computed(() => (order.value?.technicianGroup && order.value.technicianGroup.code === form.technicianGroup && !technicianGroups.value.some((g) => g.code === form.technicianGroup) ? order.value.technicianGroup.code : null))
const asksGroup = computed(() => hasPackage.value && !!form.installOption && (groupChoices.value.length > 0 || !!keptGroup.value))
// Another option, no package left, or the groups just loaded: a group that does not fit is taken off, to be picked again.
watch([() => form.installOption, hasPackage, technicianGroups], () => {
  if (!form.technicianGroup || keptGroup.value) return
  if (!hasPackage.value || (technicianGroups.value.length && !groupChoices.value.some((g) => g.code === form.technicianGroup))) form.technicianGroup = ''
})
watch(
  () => [asksFair.value, form.docDate] as const,
  async ([asks, date]) => {
    fairs.value = asks ? (await salesLookupsApi.fairs(date || undefined).catch(() => ({ items: [] as FairOption[] }))).items : []
  },
  { immediate: true },
)
const fairOptions = computed(() => {
  const own = order.value?.fair
  return own && !fairs.value.some((f) => f.code === own.code) ? [{ code: own.code, label: own.label }, ...fairs.value] : fairs.value
})
const categoryOptions = computed(() => categories.value.filter((c) => !form.siteType || c.siteTypes.includes(form.siteType as SiteType)))
const categoryName = (code: string | null | undefined) => categories.value.find((c) => c.code === code)?.name ?? code ?? '—'
const hours = (m: number) => (m % 60 ? `${(m / 60).toFixed(1)} h` : `${m / 60} h`)
const STANDARD_PAYMENT_MODES = [
  { value: 'PAID', label: 'Paid (deposit or full)' },
  { value: 'COD', label: 'Cash on delivery: the installer collects' },
  { value: 'LATER', label: 'Customer pays later' },
]
/** With the field order form: what the customer says at order time. Verified receipts still decide what is paid. */
const FIELD_PAYMENT_MODES = [
  { value: 'PAID', label: 'Paid' },
  { value: 'DEPOSIT', label: 'Partially paid (deposit)' },
  { value: 'LATER', label: 'Unpaid' },
]
const PAYMENT_MODES = computed(() => (fieldForm.value ? FIELD_PAYMENT_MODES : STANDARD_PAYMENT_MODES))
const paidSomething = computed(() => ['PAID', 'DEPOSIT', 'COD'].includes(form.paymentMode))
// Cash is not offered when ordering (the client, 28 Dec 2026, as the phone app since 14 Dec); an order kept with it shows it.
const PAYMENT_METHODS = computed(() => [
  ...(form.paymentMethod === 'CASH' || order.value?.paymentMethod === 'CASH' ? [{ value: 'CASH', label: 'Cash' }] : []),
  { value: 'TRANSFER', label: 'Bank transfer' },
  { value: 'DUITNOW', label: 'DuitNow' },
  { value: 'CARD', label: 'Card' },
  { value: 'CARD_EPP', label: 'Card EPP' },
  { value: 'CHEQUE', label: 'Cheque' },
])
watch(() => [form.paymentMode, form.paymentMethod], () => {
  if (errors.value.paymentMethod) errors.value = Object.fromEntries(Object.entries(errors.value).filter(([k]) => k !== 'paymentMethod'))
})
watch(() => [form.installOption, form.technicianGroup], () => {
  if (errors.value.technicianGroup) errors.value = Object.fromEntries(Object.entries(errors.value).filter(([k]) => k !== 'technicianGroup'))
})

// ── Official receipts (phase 5): record a payment with its proof; Account verifies it ──
const receiptOpen = ref(false)
const receiptFor = computed(() => {
  const o = order.value
  const p = o?.payments
  return o && p ? { id: o.id, docNo: o.docNo, customerName: o.customer.name, open: p.open, anyPaid: Number(p.verified) + Number(p.waiting) > 0 } : null
})
async function receiptSaved(r: ReceiptDetail) {
  toast.add({ severity: 'success', summary: `${r.docNo} recorded`, detail: 'Waiting for Account to check it against the bank.', life: 4000 })
  show(await salesOrdersApi.get(order.value!.id))
}

function show(o: OrderDetail) {
  order.value = o
  fillForm(o)
  setCrumb(o.docNo)
  if (editable.value) void loadPackageChoices()
}

const searchCustomers = async (q: string) => (await salesLookupsApi.customers(q)).items
/**
 * The customer's details fill the order, shown so they can be changed (28 Dec 2026, the client): the contact is Core's
 * contact person, else the customer's name; the phone is the customer's. Another customer brings their own details;
 * picking the same customer again keeps what was typed.
 */
function fillFromCustomer(c: CustomerOption) {
  form.contactName = c.contactName || c.name
  form.contactPhone = c.phone ?? ''
  form.deliveryAddress = c.deliveryAddress ?? ''
  // With the customer's address come its postcode and state (7 Dec 2026), and area on the field order form.
  form.deliveryPostcode = c.postcode ?? ''
  form.deliveryState = c.state ?? ''
  if (fieldForm.value) form.deliveryArea = c.area ?? ''
}
function onCustomerPicked(c: CustomerOption) {
  const before = form.customer?.code
  form.customer = c
  if (before !== c.code) fillFromCustomer(c)
}

/** Core's postcode list (7 Dec 2026): the delivery postcode fills in the state and the area; the server does the same on save. */
async function deliveryPostcodeTyped() {
  const pc = form.deliveryPostcode.trim()
  if (!/^\d{5}$/.test(pc)) return
  const r = await salesLookupsApi.postcode(pc).catch(() => null)
  if (!r?.found) return
  form.deliveryState = r.state ?? form.deliveryState
  if (fieldForm.value) form.deliveryArea = r.area ?? form.deliveryArea
}

// ── New customer (phase 5): when Sales Flow lets salespeople add one, Core makes it and the order uses it at once ──
const newCustomerOpen = ref(false)
const canAddCustomer = computed(() => editable.value && salesFlow.value.agentsAddCustomers && canDo('sales.order.edit'))
function onCustomerAdded(c: CustomerOption) {
  form.customer = c
  fillFromCustomer(c)
  errors.value = { ...errors.value, customerCode: '' }
}

// ── Lines ────────────────────────────────────────────────────────────────────
const onLines = computed(() => Object.fromEntries(form.lines.flatMap((l, i) => (l.kind === 'item' ? [[l.item.code, i + 1]] : []))))
function addItems(picked: { item: SaleItemOption; qty: string }[]) {
  for (const { item, qty } of picked) {
    form.lines.push({
      kind: 'item',
      key: nextKey++,
      item: { code: item.code, name: item.name, uomCode: item.uomCode, taxCode: item.taxCode, taxName: item.taxName, taxRate: item.taxRate, listPrice: item.listPrice },
      qty,
      // Fixed prices (phase 5): the price list's or none; otherwise the last price is offered when the list has none.
      unitPrice: trimPrice(item.listPrice ?? (salesFlow.value.fixedPrices ? '' : (item.lastSold?.price ?? ''))),
      discountPct: '',
    })
  }
}
function removeLine(key: number) {
  form.lines = form.lines.filter((l) => l.key !== key)
}
function openPicker() {
  if (!form.customer) {
    errors.value = { ...errors.value, customerCode: 'Pick the customer first, so the right price list is used.' }
    // The customer field is at the top: bring it into view and say why, so the button never seems to do nothing.
    toast.add({ severity: 'warn', summary: 'Pick the customer first', detail: 'Items are priced from the customer’s price list.', life: 3500 })
    const field = document.getElementById('so-customer')
    field?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    field?.focus({ preventScroll: true })
    return
  }
  pickerOpen.value = true
}

// ── Packages (phase 5) ───────────────────────────────────────────────────────
const packagePickerOpen = ref(false)
function addPackage({ pkg, qty, giftItemCodes }: { pkg: PackageOption; qty: string; giftItemCodes: string[] }) {
  form.lines.push({
    kind: 'package',
    key: nextKey++,
    code: pkg.code,
    name: pkg.name,
    uomCode: pkg.uomCode,
    price: pkg.price,
    taxCode: pkg.taxCode,
    taxName: pkg.taxName,
    taxRate: pkg.taxRate,
    giftRule: pkg.giftRule,
    giftChoose: pkg.giftChoose || 1,
    items: pkg.items.map((i) => ({ itemCode: i.itemCode, itemName: i.itemName, qty: plainQty(i.qty), uomCode: i.uomCode, unitPrice: i.unitPrice ?? '0' })),
    gifts: pkg.gifts,
    qty,
    giftItemCodes,
    events: pkg.events ?? [],
    declined: [],
  })
}
/** A draft's packages get their gift choices from Core again, so the agent can still change the gift. */
async function loadPackageChoices() {
  if (!form.lines.some((l) => l.kind === 'package')) return
  const running = (await salesLookupsApi.packages(form.docDate || undefined)).items
  for (const l of form.lines) {
    const p = l.kind === 'package' ? running.find((x) => x.code === l.code) : undefined
    if (l.kind === 'package' && p) {
      l.giftRule = p.giftRule
      l.giftChoose = p.giftChoose || 1
      l.gifts = p.gifts
      l.events = p.events ?? []
      l.declined = l.declined.filter((d) => l.events.some((e) => e.code === d.code))
    }
  }
  saved.value = snapshot()
}
/** Per-set quantity × whole sets, exactly: "6" × 2 → "12". */
function timesSets(qty: string, sets: string): string {
  if (!/^[1-9]\d*$/.test(sets)) return '0'
  const [whole = '0', frac = ''] = qty.split('.')
  const units = BigInt(whole + frac) * BigInt(sets)
  const s = units.toString().padStart(frac.length + 1, '0')
  return frac.length ? `${s.slice(0, -frac.length)}.${s.slice(-frac.length)}` : s
}
const packageParts = (l: EditPackage) => l.items.map((i) => ({ ...i, total: timesSets(i.qty, l.qty.trim()), preview: previewSaleLine(timesSets(i.qty, l.qty.trim()), i.unitPrice, '0', l.taxRate) }))
function linePreview(l: FormLine) {
  if (l.kind === 'item') return previewSaleLine(l.qty || '0', l.unitPrice || '0', l.discountPct || '0', l.item.taxRate)
  const parts = packageParts(l).map((p) => p.preview)
  if (parts.some((p) => p === null)) return null
  return {
    grossAmount: sumMoney(parts.map((p) => p!.grossAmount)),
    discountAmount: '0.00',
    amount: sumMoney(parts.map((p) => p!.amount)),
    taxAmount: sumMoney(parts.map((p) => p!.taxAmount)),
  }
}
const taxOf = (l: FormLine) => (l.kind === 'item' ? { code: l.item.taxCode, name: l.item.taxName } : { code: l.taxCode, name: l.taxName })
const giftName = (l: EditPackage) => l.giftItemCodes.map((c) => l.gifts.find((g) => g.itemCode === c)?.itemName ?? c).join(', ')
/** The customer does not take an event's gift, or takes it after all (7 Dec 2026). A reason is asked for. */
function declineEvent(l: EditPackage, e: PackageEventOption) {
  if (!l.declined.some((d) => d.code === e.code)) l.declined.push({ code: e.code, name: e.name, reason: '' })
}
function takeEvent(l: EditPackage, code: string) {
  l.declined = l.declined.filter((d) => d.code !== code)
}
const declinedOf = (l: EditPackage, code: string) => l.declined.find((d) => d.code === code) ?? null
const eventGiftText = (e: PackageEventOption) => e.gifts.map((g) => `${formatQty(g.qty)} × ${g.itemName}`).join(', ')
/** One gift: picking replaces it; more: ticked up to the number, all different (7 Dec 2026). */
function toggleOrderGift(l: EditPackage, code: string) {
  if (l.giftChoose <= 1) l.giftItemCodes = [code]
  else if (l.giftItemCodes.includes(code)) l.giftItemCodes = l.giftItemCodes.filter((c) => c !== code)
  else if (l.giftItemCodes.length < l.giftChoose) l.giftItemCodes = [...l.giftItemCodes, code]
}

const previews = computed(() => form.lines.map(linePreview))

// ── Vouchers (phase 5) ───────────────────────────────────────────────────────
const MONEY = /^\d+(\.\d{1,2})?$/
/** Tax codes on the order with their name and rate, for the tax a voucher lowers. */
const lineTaxes = computed(() => {
  const out = new Map<string, { name: string; rate: string }>()
  for (const l of form.lines) {
    const t = taxOf(l)
    if (!out.has(t.code)) out.set(t.code, { name: t.name, rate: l.kind === 'item' ? l.item.taxRate : l.taxRate })
  }
  return out
})
/** A voucher for a package lowers that package's tax (3 Dec 2026); any other the one picked, or the only one. */
const voucherTax = (v: EditVoucher) => {
  const pkg = v.packageCode ? form.lines.find((l): l is EditPackage => l.kind === 'package' && l.code === v.packageCode) : null
  return pkg?.taxCode ?? v.taxCode ?? (lineTaxes.value.size === 1 ? [...lineTaxes.value.keys()][0]! : null)
}
const voucherPreviews = computed(() =>
  form.vouchers.map((v) => {
    const taxCode = voucherTax(v)
    const rate = taxCode ? lineTaxes.value.get(taxCode)?.rate : undefined
    return { key: v.key, taxCode, preview: MONEY.test(v.amount) && Number(v.amount) > 0 && rate !== undefined ? previewSaleLine('1', v.amount, '0', rate) : null }
  }),
)
/**
 * Vouchers and cash rebates the order may take from the lists, when the company controls them (phase 5). Those this
 * order cannot take (its area, branch or packages) come back greyed out with why (3 Dec 2026).
 */
const listedVouchers = ref<VoucherOption[]>([])
const listedRebates = ref<VoucherOption[]>([])
const orderPackages = computed(() => [...new Set(form.lines.filter((l): l is EditPackage => l.kind === 'package').map((l) => l.code))])
async function loadVouchers(kind: VoucherKind = 'VOUCHER') {
  if (!salesFlow.value.voucherControl) return
  const branch = order.value?.branch.code ?? form.customer?.branchCode
  const facts = branch ? { branch, customer: form.customer?.code, deliveryArea: form.deliveryArea || order.value?.deliveryArea || undefined, packages: orderPackages.value } : undefined
  const items = (await salesLookupsApi.vouchers(form.docDate || undefined, isNew.value ? undefined : order.value?.id, kind, facts)).items
  if (kind === 'REBATE') listedRebates.value = items
  else listedVouchers.value = items
}
const listFor = (v: EditVoucher) => (v.kind === 'REBATE' ? listedRebates.value : listedVouchers.value)
/** This row's choices: those not on the order yet; one for packages may come again, once per set. */
const vouchersFor = (v: EditVoucher) => listFor(v).filter((x) => x.voucherNo === v.voucherNo || x.packageCodes || !form.vouchers.some((o) => o.voucherNo === x.voucherNo && o.kind === v.kind))
/** The packages on the order a picked voucher may come off (3 Dec 2026). */
const packageChoices = (v: EditVoucher) => listFor(v).find((x) => x.voucherNo === v.voucherNo)?.packageCodes?.filter((p) => orderPackages.value.includes(p)) ?? []
function pickVoucher(v: EditVoucher, no: string) {
  const picked = listFor(v).find((x) => x.voucherNo === no)
  if (!picked || !picked.usable) return
  const onOrder = picked.packageCodes?.filter((p) => orderPackages.value.includes(p)) ?? []
  Object.assign(v, { voucherNo: picked.voucherNo, description: picked.description, amount: picked.amount, packageCode: onOrder.length === 1 ? onOrder[0]! : null })
}
/** Emails the released order to the customer, saying first which company address it comes from (3 Dec 2026). */
async function emailOrder() {
  const o = order.value
  if (!o) return
  const sender = await salesLookupsApi.emailSender('ORDER_CONFIRMATION', o.branch.code)
  confirm.require({
    header: `Email ${o.docNo}?`,
    message: `To ${o.customer.name}'s email in Master Data, from ${sender.from ?? 'no address yet: set it in Configuration › Email Sending'}.`,
    acceptLabel: 'Email',
    rejectLabel: 'Cancel',
    accept: async () => {
      const r = await salesOrdersApi.email(o.id)
      toast.add({ severity: 'success', summary: `${o.docNo} emailed`, detail: `To ${r.sentTo}${r.from ? `, from ${r.from}` : ''}.`, life: 4000 })
      await load()
    },
  })
}
async function addVoucher(kind: VoucherKind = 'VOUCHER') {
  await loadVouchers(kind)
  form.vouchers.push({ key: nextKey++, voucherNo: '', description: salesFlow.value.voucherControl ? '' : 'Cash voucher', amount: '', taxCode: null, invoiceNo: null, kind, packageCode: null })
}
function removeVoucher(key: number) {
  form.vouchers = form.vouchers.filter((v) => v.key !== key)
}
const voucherErrors = (i: number) => ['voucherNo', 'amount', 'taxCode', 'packageCode'].map((k) => errors.value[`vouchers[${i}].${k}`]).filter((m): m is string => Boolean(m))
const previewTotals = computed(() => {
  const ok = previews.value.filter((p) => p !== null)
  const gross = sumMoney(ok.map((p) => p!.grossAmount))
  const discount = sumMoney(ok.map((p) => p!.discountAmount))
  const taxes = new Map<string, { name: string; amounts: string[] }>()
  form.lines.forEach((l, i) => {
    const p = previews.value[i]
    if (!p) return
    const tax = taxOf(l)
    const entry = taxes.get(tax.code) ?? { name: tax.name, amounts: [] }
    entry.amounts.push(p.taxAmount)
    taxes.set(tax.code, entry)
  })
  // Vouchers lower the tax of the items they are on: round(amount × rate, 2), as the server does.
  for (const v of voucherPreviews.value) {
    const entry = v.preview && v.taxCode ? taxes.get(v.taxCode) : undefined
    if (entry && v.preview) entry.amounts.push(`-${v.preview.taxAmount}`)
  }
  const taxLines = [...taxes].map(([code, t]) => ({ code, name: t.name, amount: sumMoney(t.amounts) }))
  const voucherTotal = sumMoney(voucherPreviews.value.map((v) => v.preview?.amount ?? '0.00'))
  const net = sumMoney([...ok.map((p) => p!.amount), `-${voucherTotal}`])
  // 5-sen rounding is applied by the server on save; the preview shows the total before it.
  return { subtotal: gross, discountTotal: discount, voucherTotal, taxLines, rounding: '0.00', total: sumMoney([net, ...taxLines.map((t) => t.amount)]) }
})
const totals = computed(() => (editable.value ? previewTotals.value : order.value?.totals))

// ── Save, release, approval ──────────────────────────────────────────────────
function validate(): boolean {
  const e: Record<string, string> = {}
  if (!form.customer) e.customerCode = 'Pick the customer from Master Data.'
  if (!form.lines.length) e.lines = 'Add at least one item.'
  form.lines.forEach((l, i) => {
    if (l.kind === 'package') {
      if (!/^[1-9]\d*$/.test(l.qty.trim())) e[`lines[${i}].qty`] = 'Packages are sold in whole sets.'
      if (l.declined.some((d) => !d.reason.trim())) e[`lines[${i}].declinedEvents`] = `Say why the customer does not take the event gift.`
      if (l.giftRule === 'CHOOSE_ONE' && l.giftItemCodes.length !== l.giftChoose) {
        e[`lines[${i}].giftItemCode`] = l.giftChoose === 1 ? `Pick the free gift for ${l.code}.` : `Pick ${l.giftChoose} different free gifts for ${l.code}.`
      }
      return
    }
    if (!isPositiveDecimal(l.qty)) e[`lines[${i}].qty`] = 'Quantity must be more than 0.'
    if (!/^\d+(\.\d{1,4})?$/.test(l.unitPrice)) e[`lines[${i}].unitPrice`] = salesFlow.value.fixedPrices ? `${l.item.code} has no price on the customer’s price list. Ask the office to add one in Core.` : 'Enter a price.'
    if (l.discountPct && !/^\d{1,3}(\.\d{1,2})?$/.test(l.discountPct)) e[`lines[${i}].discountPct`] = 'Discount like 5 or 7.5.'
  })
  form.vouchers.forEach((v, i) => {
    const word = v.kind === 'REBATE' ? 'cash rebate' : 'voucher'
    if (!v.voucherNo.trim()) e[`vouchers[${i}].voucherNo`] = salesFlow.value.voucherControl ? `Pick a ${word} from the list.` : 'Type the voucher number.'
    if (salesFlow.value.voucherControl && !v.voucherNo.trim()) return
    if (!MONEY.test(v.amount) || !(Number(v.amount) > 0)) e[`vouchers[${i}].amount`] = 'Amount more than 0, like 50.00.'
    if (packageChoices(v).length > 1 && !v.packageCode) e[`vouchers[${i}].packageCode`] = `Pick which package the ${word} comes off.`
    else if (!voucherTax(v) && lineTaxes.value.size > 1) e[`vouchers[${i}].taxCode`] = `Pick which tax the ${word} lowers.`
  })
  if (form.declinedAmount.some((d) => !d.reason.trim())) e.declinedEvents = 'Say why the customer does not take the gift.'
  if (askInstallation.value && postcodeError(form.deliveryPostcode.trim())) e.deliveryPostcode = postcodeError(form.deliveryPostcode.trim())
  errors.value = e
  return Object.keys(e).length === 0
}

async function save(): Promise<OrderDetail | null> {
  if (!validate()) {
    toast.add({ severity: 'error', summary: 'Please check the highlighted fields.', life: 4000 })
    return null
  }
  saving.value = true
  try {
    const body = {
      customerCode: form.customer!.code,
      // With the field order form the server keeps the day the order was keyed, and asks the area instead.
      ...(fieldForm.value ? { deliveryArea: form.deliveryArea } : { docDate: form.docDate || undefined, deliveryWantedBy: form.deliveryWantedBy || null }),
      ...(showSalesType.value && { salesTypeCode: form.salesTypeCode, fairEventCode: asksFair.value ? form.fairEventCode : '' }),
      declinedEvents: form.declinedAmount.map((d) => ({ code: d.code, reason: d.reason.trim() })),
      contactName: form.contactName,
      contactPhone: form.contactPhone,
      billingName: form.billingName,
      billingAddress: form.billingAddress,
      paymentMode: form.paymentMode,
      paymentMethod: paidSomething.value ? form.paymentMethod : '',
      customerPoRef: form.customerPoRef,
      project: form.project,
      deliveryAddress: form.deliveryAddress,
      ...(askInstallation.value && {
        installOption: form.installOption,
        installDate: form.installOption === 'INSTALLATION' ? form.installDate || null : null,
        ...(fieldForm.value && { installDate2: form.installOption === 'INSTALLATION' ? form.installDate2 || null : null }),
        // Morning or afternoon goes with its date (3 Dec 2026); 12 noon divides them.
        installPeriod: form.installOption === 'INSTALLATION' && form.installDate ? form.installPeriod || null : null,
        ...(fieldForm.value && { installPeriod2: form.installOption === 'INSTALLATION' && form.installDate2 ? form.installPeriod2 || null : null }),
        siteType: form.installOption === 'INSTALLATION' ? form.siteType : '',
        jobCategory: form.installOption === 'INSTALLATION' ? form.jobCategory : '',
        ...((technicianGroups.value.length || order.value?.technicianGroup) && { technicianGroup: hasPackage.value ? form.technicianGroup : '' }),
        deliveryPostcode: form.deliveryPostcode.trim(),
        deliveryState: form.deliveryState,
      }),
      lines: form.lines.map((l) =>
        l.kind === 'package'
          ? {
              packageCode: l.code,
              qty: l.qty.trim(),
              giftItemCodes: l.giftRule === 'CHOOSE_ONE' ? l.giftItemCodes : [],
              declinedEvents: l.declined.map((d) => ({ code: d.code, reason: d.reason.trim() })),
            }
          : { itemCode: l.item.code, qty: l.qty, unitPrice: l.unitPrice, discountPct: l.discountPct || '0' },
      ),
      vouchers: form.vouchers.map((v) => ({ voucherNo: v.voucherNo.trim(), amount: v.amount, description: v.description.trim() || undefined, taxCode: voucherTax(v), kind: v.kind, packageCode: v.packageCode })),
    }
    const result = isNew.value ? await salesOrdersApi.create(body) : await salesOrdersApi.update(id.value, { ...body, version: order.value!.version })
    toast.add({ severity: 'success', summary: isNew.value ? `${result.docNo} saved as draft` : 'Draft saved', detail: result.activity.find((a) => a.action === 'credit_check')?.message, life: 3500 })
    if (isNew.value) await router.replace(`/sales/orders/${result.id}`)
    show(result)
    return result
  } catch (error) {
    if (error instanceof ApiError) errors.value = { ...errors.value, ...error.fieldErrors }
    return null
  } finally {
    saving.value = false
  }
}

async function release() {
  if (dirty.value && !(await save())) return
  const o = order.value!
  if (!o.allowedActions.includes('release')) return
  // The app's rule: with every item in stock, the installation needs the customer's preferred date (phase 5).
  if (o.installation.dateNeeded && !o.installation.preferredDate) {
    errors.value = { ...errors.value, installDate: "Pick the customer's preferred installation date. It is needed when every item is in stock." }
    document.getElementById('so-install-date')?.focus()
    return
  }
  // The technician group of the order's option, on an order with a package (28 Dec 2026); the server checks too.
  if (asksGroup.value && !form.technicianGroup) {
    errors.value = { ...errors.value, technicianGroup: 'Pick the technician group.' }
    document.getElementById('so-technician-group')?.focus()
    return
  }
  // How the customer pays is needed once something is paid or collected (28 Dec 2026, no "Not said"); the server checks too.
  if (paidSomething.value && !form.paymentMethod) {
    errors.value = { ...errors.value, paymentMethod: 'Pick how the customer pays.' }
    document.getElementById('so-pay-method')?.focus()
    return
  }
  confirm.require({
    header: `Release ${o.docNo}?`,
    message: `${o.docNo} is locked and shown in the delivery list. After release, change it by revision or cancel the undelivered balance.`,
    acceptLabel: 'Release',
    rejectLabel: 'Cancel',
    accept: async () => {
      const result = await salesOrdersApi.release(o.id, o.version)
      show(result)
      toast.add({ severity: 'success', summary: `${result.docNo} released`, detail: 'Event sales.order.released saved.', life: 4000 })
    },
  })
}

async function requestApproval() {
  reasonError.value = ''
  if (!reason.value.trim()) {
    reasonError.value = 'Type a reason for the approver.'
    return
  }
  if (dirty.value && !(await save())) return
  const o = order.value!
  saving.value = true
  try {
    show(await salesOrdersApi.requestApproval(o.id, o.version, reason.value.trim()))
    reason.value = ''
    notifyApprovalsChanged()
    toast.add({ severity: 'success', summary: 'Approval requested', detail: `${o.docNo} is waiting for ${order.value?.approval.waitingFor ?? 'the approver'}.`, life: 4000 })
  } finally {
    saving.value = false
  }
}

function deleteDraft() {
  const o = order.value!
  confirm.require({
    header: `Delete ${o.docNo}?`,
    message: `The draft is removed. Its number ${o.docNo} is not used again.`,
    acceptLabel: 'Delete draft',
    rejectLabel: 'Keep it',
    acceptClass: 'p-button-danger',
    accept: async () => {
      await salesOrdersApi.remove(o.id, o.version)
      toast.add({ severity: 'success', summary: `${o.docNo} deleted`, life: 3000 })
      notifyApprovalsChanged()
      void router.push('/sales/orders')
    },
  })
}

async function revise(why: string) {
  const o = order.value!
  saving.value = true
  try {
    show(await salesOrdersApi.revise(o.id, o.version, why))
    reviseOpen.value = false
    toast.add({ severity: 'success', summary: `Revision ${order.value!.revisions.number} started`, detail: `${o.docNo} is back in draft. Change it, then release it again.`, life: 4500 })
  } finally {
    saving.value = false
  }
}

function discardRevision() {
  const o = order.value!
  confirm.require({
    header: `Discard revision ${o.revisions.number}?`,
    message: `Your changes are dropped and ${o.docNo} goes back to revision ${o.revisions.number - 1}, as it was released.`,
    acceptLabel: 'Discard revision',
    rejectLabel: 'Keep editing',
    acceptClass: 'p-button-danger',
    accept: async () => {
      show(await salesOrdersApi.discardRevision(o.id, o.version))
      notifyApprovalsChanged()
      toast.add({ severity: 'success', summary: 'Revision discarded', detail: `${o.docNo} is back to revision ${order.value!.revisions.number}.`, life: 3500 })
    },
  })
}

function keepAsDraft() {
  reason.value = ''
  toast.add({ severity: 'info', summary: 'Kept as draft', detail: 'The order stays a draft. Request approval when you are ready.', life: 3000 })
}
function backToEdit() {
  document.getElementById('so-lines')?.scrollIntoView({ behavior: 'smooth' })
}

/** Opens WhatsApp with the order's summary written for the customer. Nothing is sent until the person presses Send there. */
function shareOnWhatsapp() {
  const share = order.value?.share
  if (!share) return
  window.open(`https://wa.me/${share.number ?? ''}?text=${encodeURIComponent(share.text)}`, '_blank', 'noopener,noreferrer')
  if (!share.number) toast.add({ severity: 'info', summary: 'Pick the chat in WhatsApp', detail: `${order.value!.customer.name} has no phone number WhatsApp can use in Core.`, life: 5000 })
}
async function createProforma(orderId: string) {
  const p = await salesProformasApi.create({ salesOrderId: orderId })
  toast.add({ severity: 'success', summary: `${p.docNo} created`, detail: 'Deposit 30% by default. Check it, then release.', life: 3500 })
  void router.push(`/sales/proformas/${p.id}`)
}
async function createDelivery(orderId: string) {
  const d = await salesDeliveriesApi.create(orderId)
  toast.add({ severity: 'success', summary: `${d.docNo} created`, detail: 'Check what leaves the warehouse, then confirm.', life: 3500 })
  void router.push(`/sales/deliveries/${d.id}`)
}
const transferItems = computed(() => {
  const o = order.value
  if (!o) return []
  return [
    { label: 'Delivery order', disabled: !can('deliver'), command: () => createDelivery(o.id) },
    { label: 'Invoice', disabled: !can('invoice'), command: () => router.push({ path: '/sales/invoices/new', query: { order: o.id } }) },
    { label: 'Proforma invoice', disabled: !can('proforma'), command: () => createProforma(o.id) },
    { label: 'Cancel balance', disabled: !can('cancelBalance'), command: () => router.push({ path: '/sales/cancel-orders/new', query: { order: o.id } }) },
  ]
})

// ── Display ──────────────────────────────────────────────────────────────────
const title = computed(() => (isNew.value ? 'New sales order' : `Sales order ${order.value?.docNo ?? ''}`))
const chip = computed(() => {
  const o = order.value
  if (!o) return null
  if (o.balanceCancelled) return { status: 'CANCELLED', label: 'Balance cancelled' }
  if (o.status === 'PARTIAL') return { status: 'RELEASED', label: 'Released' }
  return { status: o.approval.state === 'APPROVED' && o.status === 'DRAFT' ? 'APPROVED' : o.status, label: o.approval.state === 'APPROVED' && o.status === 'DRAFT' ? 'Approved' : o.statusLabel }
})
const partialChip = computed(() => {
  const o = order.value
  return o && o.status === 'PARTIAL' ? `Partial · ${formatQty(o.quantities.delivered)} of ${formatQty(o.quantities.ordered)} delivered` : null
})
const released = computed(() => Boolean(order.value && !['DRAFT', 'PENDING_APPROVAL'].includes(order.value.status)))
const credit = computed(() => order.value?.credit.snapshot ?? null)
const showCreditFailed = computed(() => Boolean(order.value && order.value.status === 'DRAFT' && (order.value.credit.needsApproval || order.value.credit.blocked)))
/** The price range (phase 5): prices outside it wait for the Sales Manager. Shown on its own when credit is fine. */
const priceNeedsApproval = computed(() => Boolean(order.value && order.value.status === 'DRAFT' && order.value.price.needsApproval))
const showPricePanel = computed(() => priceNeedsApproval.value && !showCreditFailed.value)
/** A revision after booking or with a price change (phase 5) waits for the Sales Manager. */
const revisionNeedsApproval = computed(() => Boolean(order.value && order.value.status === 'DRAFT' && order.value.revisions.needsApproval))
const showRevisionPanel = computed(() => revisionNeedsApproval.value && !showCreditFailed.value && !priceNeedsApproval.value)
const creditChip = computed(() => {
  const r = order.value?.credit.result
  if (r === 'OVER_LIMIT' || r === 'BLOCKED') return { status: 'REJECTED', label: 'Over limit', group: 'cancelled' as const }
  if (r === 'WARNED') return { status: 'PENDING_APPROVAL', label: 'Warning', group: 'pending' as const }
  if (r === 'APPROVED') return { status: 'APPROVED', label: 'Approved', group: 'done' as const }
  return { status: 'DONE', label: 'Passed', group: 'done' as const }
})
/** Credit bar: owed before (grey) and this order (purple) against the limit. */
const bar = computed(() => {
  const c = credit.value
  if (!c?.creditLimit || Number(c.creditLimit) <= 0) return null
  const limit = Number(c.creditLimit)
  const before = Number(c.owed) + Number(c.otherOpen)
  return { before: Math.min(100, (before / limit) * 100), mine: Math.max(0, Math.min(100 - (before / limit) * 100, (Number(c.thisDocument) / limit) * 100)) }
})
const lineHint = (l: EditLine) =>
  l.item.listPrice ? `Price list${order.value ? ` ${order.value.priceList.name}` : ''}: RM ${formatPrice(l.item.listPrice)}` : 'Not on the price list'
const belowList = (l: EditLine) => Boolean(l.item.listPrice && l.unitPrice && Number(l.unitPrice) < Number(l.item.listPrice))
/** With the price range on: a preview of the server's check for the hint under the line (net after discount vs the list). */
function outsideRange(l: EditLine): boolean {
  const r = order.value?.price.range
  const list = Number(l.item.listPrice ?? 0)
  if (!r || !list || !l.unitPrice) return false
  const net = Number(l.unitPrice) * (1 - Number(l.discountPct || 0) / 100)
  return net < list * (1 - Number(r.belowPct) / 100) - 0.00001 || net > list * (1 + Number(r.abovePct) / 100) + 0.00001
}
const lineNote = (l: EditLine) => {
  if (order.value?.price.rangeOn) return outsideRange(l) ? ` · outside the ${Number(order.value.price.range!.belowPct)}% below to ${Number(order.value.price.range!.abovePct)}% above range: the Sales Manager approves` : ''
  return belowList(l) ? ' · below the price list, invoices at this price need approval' : ''
}
const lineErrors = (i: number) =>
  ['itemCode', 'packageCode', 'qty', 'unitPrice', 'discountPct', 'giftItemCode', 'declinedEvents'].map((k) => errors.value[`lines[${i}].${k}`]).filter((m): m is string => Boolean(m))

/** Released or locked order: a package shows as one line with its items and its gift under it (FsOrder.html). */
type ViewRow =
  | { kind: 'line'; line: OrderLine; sub: boolean }
  | { kind: 'package'; key: string; pkg: NonNullable<OrderLine['package']>; amount: string; taxName: string }
  | { kind: 'declined'; key: string; event: DeclinedEvent }
const viewRows = computed<ViewRow[]>(() => {
  const lines = order.value?.lines ?? []
  const rows: ViewRow[] = []
  const seen = new Set<number>()
  for (const l of lines) {
    if (!l.package) {
      rows.push({ kind: 'line', line: l, sub: false })
      continue
    }
    if (seen.has(l.package.group)) continue
    seen.add(l.package.group)
    const own = lines.filter((x) => x.package?.group === l.package!.group)
    rows.push({ kind: 'package', key: `pk-${l.package.group}`, pkg: l.package, amount: sumMoney(own.map((x) => x.amount)), taxName: l.taxName })
    for (const x of own) rows.push({ kind: 'line', line: x, sub: true })
    for (const d of l.package.declinedEvents ?? []) rows.push({ kind: 'declined', key: `dc-${l.package.group}-${d.code}`, event: d })
  }
  return rows
})
</script>

<template>
  <div v-if="loading" class="erp-card px-6 py-10 text-center text-[13px] text-erp-muted">Loading…</div>

  <template v-else>
    <PageHeader :title="title" document :branch="order?.branch.code">
      <template #chip>
        <StatusChip v-if="chip" :status="chip.status" :label="chip.label" />
        <StatusChip v-else status="DRAFT" label="New" />
        <StatusChip v-if="partialChip" status="PARTIAL" :label="partialChip" />
      </template>
      <template v-if="order" #subtitle>
        {{ order.customer.name }}
        <template v-if="order.quotation">
          · from quotation <RouterLink :to="docRoute('SAL_QUOTATION', order.quotation.id)!" class="erp-link">{{ order.quotation.no }}</RouterLink>
        </template>
        <template v-else-if="order.enquiryNo"> · from enquiry {{ order.enquiryNo }}</template>
        · Revision {{ order.revisions.number }}
      </template>
      <template v-else #subtitle>Pick the customer and add items. The SO number is given when you save.</template>

      <template #actions>
        <template v-if="editable">
          <RouterLink v-if="!isNew" to="/sales/orders" class="erp-btn erp-btn-secondary">Back</RouterLink>
          <button v-if="can('delete')" type="button" class="erp-btn erp-btn-delete" :disabled="saving" @click="deleteDraft">Delete draft</button>
          <button v-if="can('discardRevision')" type="button" class="erp-btn erp-btn-secondary" :disabled="saving" @click="discardRevision">Discard revision</button>
          <button type="button" data-tour="action:save-draft" class="erp-btn" :class="isNew ? 'erp-btn-primary' : 'erp-btn-secondary'" :disabled="saving || (!isNew && !dirty)" @click="save">Save draft</button>
          <button v-if="!isNew && !showCreditFailed && !priceNeedsApproval && !revisionNeedsApproval" type="button" data-tour="action:release" class="erp-btn erp-btn-primary" :disabled="saving || !can('release')" @click="release">Release</button>
        </template>
        <template v-else-if="order && released">
          <RouterLink :to="`/sales/orders/${order.id}/print`" data-tour="so:print" class="erp-btn erp-btn-secondary">Print</RouterLink>
          <button v-if="can('email')" type="button" class="erp-btn erp-btn-secondary" data-tour-sensitive @click="emailOrder">Email</button>
          <button v-if="order.share" type="button" data-tour="action:whatsapp" data-tour-sensitive class="erp-btn erp-btn-secondary" @click="shareOnWhatsapp">
            <MessageCircle :size="14" aria-hidden="true" />WhatsApp
          </button>
          <button
            type="button"
            data-tour="action:revise"
            class="erp-btn erp-btn-secondary"
            :disabled="!can('revise')"
            :title="order.revisions.notRevisable ?? (order.revisions.switchOn ? undefined : 'Turn on revisions in Operation Policies › Sales Flow.')"
            @click="reviseOpen = true"
          >
            Revise
          </button>
          <RouterLink :to="`/sales/orders/${order.id}/flow`" class="erp-btn erp-btn-secondary">Document flow</RouterLink>
          <button type="button" class="erp-btn erp-btn-primary" @click="transferMenu?.toggle($event)">Transfer to <ChevronDown :size="14" aria-hidden="true" /></button>
          <Menu ref="transferMenu" :model="transferItems" popup />
        </template>
        <RouterLink v-else to="/sales/orders" class="erp-btn erp-btn-secondary">Back</RouterLink>
      </template>
    </PageHeader>

    <div class="grid grow items-start gap-4 grid-cols-[minmax(0,1fr)_330px]">
      <div class="flex min-w-0 flex-col gap-4">
        <NoticeBanner v-if="released && order">
          <span class="inline-flex items-center gap-2">
            <Lock :size="14" aria-hidden="true" />
            Released {{ order.releasedAt ? formatDateTime(order.releasedAt) : '' }} by {{ order.releasedByName }}. Header and lines are locked. Change by revision, or cancel the undelivered balance.
          </span>
        </NoticeBanner>
        <NoticeBanner v-else-if="order?.revisions.inRevision && order.status === 'DRAFT'" kind="warning" data-tour="so:revision">
          <strong>Revision {{ order.revisions.number }}</strong> is in draft<template v-if="order.revisions.reason">: “{{ order.revisions.reason }}”</template>.
          <template v-if="order.revisions.changes.length"> Changes so far: {{ order.revisions.changes.join('; ') }}.</template>
          <template v-else> Nothing is changed yet.</template>
          Release it to send it out again under the same number, or discard it.
        </NoticeBanner>
        <NoticeBanner v-else-if="order?.status === 'PENDING_APPROVAL'" kind="warning">
          Waiting for <strong>{{ order.approval.waitingFor }}</strong> to approve: {{ order.approval.reason }}. The order is locked until someone decides.
        </NoticeBanner>
        <NoticeBanner v-else-if="order?.approval.state === 'REJECTED' && order.status === 'DRAFT'" kind="error">
          Rejected by {{ order.approval.decidedBy }}<template v-if="order.approval.comment">: “{{ order.approval.comment }}”</template>. Change the order and request approval again.
        </NoticeBanner>
        <NoticeBanner v-else-if="order?.approval.state === 'APPROVED' && order.status === 'DRAFT'">
          {{ order.revisions.inRevision ? 'Approved' : 'Credit approved' }} by {{ order.approval.decidedBy }}<template v-if="order.approval.comment"> · “{{ order.approval.comment }}”</template>. You can release the order.
        </NoticeBanner>

        <!-- Header fields (SalesOrderForm.html order), in cards like the other forms: order, delivery and billing, payment, installation -->
        <section data-tour="so:header" class="erp-card flex flex-col gap-3.5 px-5 py-[18px]">
          <h2 class="m-0 text-[15px] font-bold">Order</h2>
          <!-- Sales Type (1 Dec 2026): asked once the company keeps any; needed to release -->
          <div v-if="showSalesType" class="flex flex-col gap-1.5 text-xs font-medium text-erp-muted">
            <span>Sales type <span class="text-note-error-text">*</span></span>
            <div v-if="editable" class="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Sales type">
              <button
                v-for="t in typeOptions"
                :key="t.code"
                type="button"
                role="radio"
                class="erp-type-pick"
                :data-color="t.color"
                :class="{ on: form.salesTypeCode === t.code }"
                :aria-checked="form.salesTypeCode === t.code"
                @click="form.salesTypeCode = form.salesTypeCode === t.code ? '' : t.code"
              >
                {{ t.name }}
              </button>
            </div>
            <div v-else>
              <span v-if="order?.salesType" class="erp-type-chip" :data-color="order.salesType.color">{{ order.salesType.name }}</span>
              <span v-else class="text-erp-text">—</span>
            </div>
            <span v-if="errors.salesTypeCode" class="text-note-error-text" role="alert">{{ errors.salesTypeCode }}</span>
          </div>
          <!-- Fair (7 Dec 2026): the gift event the order was sold at, when its type picks the fair -->
          <FormField v-if="asksFair || order?.fair" label="Fair *" for="so-fair" :error="errors.fairEventCode" class="max-w-[420px]">
            <select v-if="editable" id="so-fair" v-model="form.fairEventCode" class="erp-input">
              <option value="">Please select</option>
              <option v-for="f in fairOptions" :key="f.code" :value="f.code">{{ f.label }}</option>
            </select>
            <div v-else class="erp-input-ro">{{ order?.fair?.label ?? '—' }}</div>
            <span v-if="editable && asksFair && !fairOptions.length" class="text-xs font-normal">No fair is open on this order's date. Add one in Core › Gift Events.</span>
          </FormField>
          <div class="grid grid-cols-4 gap-x-4 gap-y-3">
          <FormField
            class="col-span-2"
            data-tour="so:customer"
            :data-filled="form.customer ? 'true' : 'false'"
            :label="form.customer ? `Customer · ${form.customer.code}` : 'Customer · from Master Data'"
            :error="errors.customerCode"
            for="so-customer"
          >
            <MasterDataPicker
              v-if="editable"
              v-model="form.customer"
              input-id="so-customer"
              :search="searchCustomers"
              :invalid="Boolean(errors.customerCode)"
              :display="(c) => c.name"
              placeholder="Type a customer code or name"
              @picked="onCustomerPicked"
            />
            <div v-else class="erp-input-ro">{{ form.customer?.name }}</div>
            <button v-if="canAddCustomer" type="button" data-tour="so:new-customer" class="erp-link self-start cursor-pointer border-0 bg-transparent p-0 text-xs font-semibold text-erp-link" @click="newCustomerOpen = true">+ New customer</button>
          </FormField>
          <FormField label="Contact" for="so-contact">
            <input v-if="editable" id="so-contact" v-model="form.contactName" class="erp-input" maxlength="100" />
            <div v-else class="erp-input-ro">{{ form.contactName || '—' }}</div>
          </FormField>
          <FormField label="Contact phone" for="so-phone">
            <input v-if="editable" id="so-phone" v-model="form.contactPhone" class="erp-input" maxlength="30" placeholder="Empty: the customer's" />
            <div v-else class="erp-input-ro">{{ form.contactPhone || '—' }}</div>
          </FormField>
          <FormField v-if="fieldForm" label="Order date" for="so-date-fixed">
            <div id="so-date-fixed" class="erp-input-ro">{{ formatDate(form.docDate) }}</div>
          </FormField>
          <FormField v-if="!fieldForm" label="Order date" for="so-date">
            <DatePicker v-if="editable" input-id="so-date" :model-value="isoToDate(form.docDate)" date-format="d M yy" show-icon fluid class="erp-date" @update:model-value="form.docDate = dateToIso($event)" />
            <div v-else class="erp-input-ro">{{ formatDate(form.docDate) }}</div>
          </FormField>
          <FormField v-if="!fieldForm" label="Delivery wanted by" for="so-wanted">
            <DatePicker
              v-if="editable"
              input-id="so-wanted"
              :model-value="isoToDate(form.deliveryWantedBy)"
              :min-date="isoToDate(form.docDate) ?? undefined"
              date-format="d M yy"
              show-icon
              show-button-bar
              fluid
              class="erp-date"
              @update:model-value="form.deliveryWantedBy = dateToIso($event)"
            />
            <div v-else class="erp-input-ro">{{ formatDate(form.deliveryWantedBy) || '—' }}</div>
          </FormField>
          <FormField label="Customer PO ref" for="so-poref">
            <input v-if="editable" id="so-poref" v-model="form.customerPoRef" class="erp-input" maxlength="50" />
            <div v-else class="erp-input-ro">{{ form.customerPoRef || '—' }}</div>
          </FormField>
          <FormField v-if="!fieldForm" label="Project" for="so-project">
            <input v-if="editable" id="so-project" v-model="form.project" class="erp-input" maxlength="100" />
            <div v-else class="erp-input-ro">{{ form.project || '—' }}</div>
          </FormField>
          </div>
          <!-- What the order takes from the customer and the person keying it: read only -->
          <dl class="m-0 grid grid-cols-4 gap-x-4 rounded-[10px] border border-erp-border bg-erp-head px-3.5 py-2.5 text-[13px]">
            <div class="flex min-w-0 flex-col gap-0.5"><dt class="text-xs text-erp-muted">Branch</dt><dd class="m-0 truncate font-medium">{{ order?.branch.name ?? '—' }}</dd></div>
            <div class="flex min-w-0 flex-col gap-0.5"><dt class="text-xs text-erp-muted">Sales agent</dt><dd class="m-0 truncate font-medium">{{ order?.agent.name ?? user?.name }}<span v-if="order?.salesGroup" class="text-erp-muted"> · {{ order.salesGroup }}</span></dd></div>
            <div class="flex min-w-0 flex-col gap-0.5"><dt class="text-xs text-erp-muted">Currency · tax mode</dt><dd class="m-0 truncate font-medium">{{ order?.currency ?? 'MYR' }} · Exclusive</dd></div>
            <div class="flex min-w-0 flex-col gap-0.5"><dt class="text-xs text-erp-muted">Credit term</dt><dd class="m-0 truncate font-medium">{{ form.customer ? `${order?.creditTermDays ?? form.customer.creditTermDays} days` : '—' }}</dd></div>
          </dl>
        </section>

        <section class="erp-card flex flex-col gap-3.5 px-5 py-[18px]">
          <h2 class="m-0 text-[15px] font-bold">Delivery and billing</h2>
          <div class="grid grid-cols-4 gap-x-4 gap-y-3">
          <FormField label="Delivery address" class="col-span-2" for="so-address">
            <input v-if="editable" id="so-address" v-model="form.deliveryAddress" class="erp-input" maxlength="300" />
            <div v-else class="erp-input-ro">{{ form.deliveryAddress || '—' }}</div>
          </FormField>
            <template v-if="askInstallation">
            <FormField data-tour="so:postcode" label="Postcode" :error="errors.deliveryPostcode" for="so-postcode">
              <input v-if="editable" id="so-postcode" v-model="form.deliveryPostcode" class="erp-input" inputmode="numeric" maxlength="5" placeholder="e.g. 40150" @input="deliveryPostcodeTyped" />
              <div v-else class="erp-input-ro">{{ form.deliveryPostcode || '—' }}</div>
            </FormField>
            <FormField data-tour="so:state" label="State" :error="errors.deliveryState" for="so-state">
              <select v-if="editable" id="so-state" v-model="form.deliveryState" class="erp-input">
                <option value="">—</option>
                <option v-for="s in MY_STATES" :key="s" :value="s">{{ s }}</option>
              </select>
              <div v-else class="erp-input-ro">{{ form.deliveryState || '—' }}</div>
            </FormField>
            </template>
          <FormField v-if="fieldForm" label="Delivery area" :error="errors.deliveryArea" for="so-area">
            <select v-if="editable" id="so-area" v-model="form.deliveryArea" class="erp-input">
              <option value="">Not given</option>
              <option v-if="form.deliveryArea && !areas.includes(form.deliveryArea)" :value="form.deliveryArea">{{ form.deliveryArea }}</option>
              <option v-for="a in areas" :key="a" :value="a">{{ a }}</option>
            </select>
            <div v-else class="erp-input-ro">{{ form.deliveryArea || '—' }}</div>
          </FormField>
          <FormField label="Billing name" for="so-bill-name">
            <input v-if="editable" id="so-bill-name" v-model="form.billingName" class="erp-input" maxlength="150" placeholder="Empty: the customer's" />
            <div v-else class="erp-input-ro">{{ form.billingName || '—' }}</div>
          </FormField>
          <FormField label="Billing address" :class="fieldForm ? 'col-span-2' : 'col-span-3'" for="so-bill-address">
            <input v-if="editable" id="so-bill-address" v-model="form.billingAddress" class="erp-input" maxlength="300" placeholder="Empty: the customer's" />
            <div v-else class="erp-input-ro">{{ form.billingAddress || '—' }}</div>
          </FormField>
          </div>
          <p v-if="askInstallation" class="m-0 text-xs text-erp-muted">The office needs the postcode and state before booking the installer.</p>
        </section>

        <section class="erp-card flex flex-col gap-3.5 px-5 py-[18px]">
          <h2 class="m-0 text-[15px] font-bold">Payment</h2>
          <div class="grid grid-cols-4 gap-x-4 gap-y-3">
          <FormField :label="fieldForm ? 'Payment status' : 'Payment'" for="so-pay-mode">
            <select v-if="editable" id="so-pay-mode" v-model="form.paymentMode" class="erp-input">
              <option value="">Not said</option>
              <option v-for="m in PAYMENT_MODES" :key="m.value" :value="m.value">{{ m.label }}</option>
            </select>
            <div v-else class="erp-input-ro">{{ order?.paymentModeLabel ?? '—' }}</div>
          </FormField>
          <FormField :label="(fieldForm ? 'Payment method' : 'Paid by') + (paidSomething ? ' *' : '')" :error="errors.paymentMethod" for="so-pay-method">
            <select v-if="editable" id="so-pay-method" v-model="form.paymentMethod" class="erp-input" :disabled="!paidSomething">
              <option value="" disabled>{{ paidSomething ? 'Pick one' : '—' }}</option>
              <option v-for="m in PAYMENT_METHODS" :key="m.value" :value="m.value">{{ m.label }}</option>
            </select>
            <div v-else class="erp-input-ro">{{ order?.paymentMethodLabel ?? '—' }}</div>
          </FormField>
            <p class="col-span-2 m-0 self-end pb-2 text-xs text-erp-muted">
              {{ fieldForm ? 'What the customer says when ordering. Verified official receipts decide what is paid.' : 'How the customer will pay. Official receipts decide what is paid.' }}
            </p>
          </div>
        </section>

        <section v-if="askInstallation" class="erp-card flex flex-col gap-3.5 px-5 py-[18px]">
          <h2 class="m-0 text-[15px] font-bold">Installation</h2>
          <div class="grid grid-cols-4 gap-x-4 gap-y-3">
            <FormField data-tour="so:installation" label="Installation" for="so-install">
              <select v-if="editable" id="so-install" v-model="form.installOption" class="erp-input">
                <option v-for="o in INSTALL_OPTIONS" :key="o.value" :value="o.value">{{ o.label }}</option>
              </select>
              <div v-else class="erp-input-ro">{{ order?.installation.optionLabel ?? '—' }}</div>
            </FormField>
            <FormField data-tour="so:site-type" label="Site" :error="errors.siteType" for="so-site-type">
              <select v-if="editable" id="so-site-type" v-model="form.siteType" class="erp-input" :disabled="form.installOption !== 'INSTALLATION'">
                <option value="">Not given</option>
                <option v-for="s in SITE_TYPES" :key="s.value" :value="s.value">{{ s.label }}</option>
              </select>
              <div v-else class="erp-input-ro">{{ order?.installation.siteTypeLabel ?? '—' }}</div>
            </FormField>
            <FormField v-if="editable ? asksGroup : order?.technicianGroup" label="Technician group *" :error="errors.technicianGroup" for="so-technician-group">
              <select v-if="editable" id="so-technician-group" v-model="form.technicianGroup" class="erp-input">
                <option value="">Please select</option>
                <option v-if="keptGroup" :value="keptGroup">{{ keptGroup }}</option>
                <option v-for="g in groupChoices" :key="g.code" :value="g.code">{{ g.code }}</option>
              </select>
              <div v-else class="erp-input-ro">{{ order?.technicianGroup?.code ?? '—' }}</div>
            </FormField>
            <FormField v-if="categories.length" data-tour="so:job-category" label="Job category" for="so-job-category">
              <select v-if="editable" id="so-job-category" v-model="form.jobCategory" class="erp-input" :disabled="form.installOption !== 'INSTALLATION'">
                <option value="">Not given</option>
                <option v-for="c in categoryOptions" :key="c.code" :value="c.code">{{ c.name }} ({{ hours(c.minutes) }})</option>
              </select>
              <div v-else class="erp-input-ro">{{ order?.installation.jobCategory ? categoryName(order.installation.jobCategory) : '—' }}</div>
            </FormField>
            <FormField data-tour="so:install-date" :data-filled="form.installDate ? 'true' : 'false'" label="Preferred date" :error="errors.installDate" for="so-install-date">
              <DatePicker
                v-if="editable"
                input-id="so-install-date"
                :model-value="isoToDate(form.installDate)"
                :min-date="isoToDate(form.docDate) ?? undefined"
                :disabled="form.installOption !== 'INSTALLATION'"
                date-format="d M yy"
                show-icon
                show-button-bar
                fluid
                class="erp-date"
                :invalid="Boolean(errors.installDate)"
                @update:model-value="form.installDate = dateToIso($event)"
              />
              <div v-else class="erp-input-ro">
                {{ order?.installation.option !== 'INSTALLATION' ? '—' : order.installation.preferredDate ? formatDate(order.installation.preferredDate) : order.installation.afterStock ? 'After stock arrives' : 'Not set' }}{{ order?.installPeriod ? ` · ${PERIOD_LABEL[order.installPeriod]}` : '' }}
              </div>
              <div v-if="editable" class="mt-1 flex gap-3 text-xs" role="radiogroup" aria-label="Time of day for the preferred date">
                <label v-for="o in PERIOD_OPTIONS" :key="o.value" class="flex items-center gap-1"><input v-model="form.installPeriod" type="radio" :value="o.value" :disabled="form.installOption !== 'INSTALLATION' || !form.installDate" />{{ o.label }}</label>
              </div>
              <span v-if="errors.installPeriod" class="text-xs text-note-error-text">{{ errors.installPeriod }}</span>
            </FormField>
            <FormField v-if="fieldForm" label="Second preferred date" :error="errors.installDate2" for="so-install-date2">
              <DatePicker
                v-if="editable"
                input-id="so-install-date2"
                :model-value="isoToDate(form.installDate2)"
                :min-date="isoToDate(form.docDate) ?? undefined"
                :disabled="form.installOption !== 'INSTALLATION' || !form.installDate"
                date-format="d M yy"
                show-icon
                show-button-bar
                fluid
                class="erp-date"
                :invalid="Boolean(errors.installDate2)"
                @update:model-value="form.installDate2 = dateToIso($event)"
              />
              <div v-else class="erp-input-ro">{{ order?.installDate2 ? formatDate(order.installDate2) : '—' }}{{ order?.installPeriod2 ? ` · ${PERIOD_LABEL[order.installPeriod2]}` : '' }}</div>
              <div v-if="editable" class="mt-1 flex gap-3 text-xs" role="radiogroup" aria-label="Time of day for the second preferred date">
                <label v-for="o in PERIOD_OPTIONS" :key="o.value" class="flex items-center gap-1"><input v-model="form.installPeriod2" type="radio" :value="o.value" :disabled="form.installOption !== 'INSTALLATION' || !form.installDate2" />{{ o.label }}</label>
              </div>
              <span v-if="errors.installPeriod2" class="text-xs text-note-error-text">{{ errors.installPeriod2 }}</span>
            </FormField>
            <p class="m-0 self-end pb-2 text-xs" :class="['col-span-2', editable && order?.installation.dateNeeded && !form.installDate && form.installOption === 'INSTALLATION' ? 'text-attention' : 'text-erp-muted']">
              <template v-if="order?.installBooking">Installer booked: {{ order.installBooking }}.</template>
              <template v-else>{{ editable ? installHint : order?.installation.option === 'INSTALLATION' ? 'The office books the installer and slot.' : '' }}</template>
            </p>
          </div>
        </section>

        <!-- Lines -->
        <section id="so-lines" data-tour="so:lines" class="erp-card flex flex-col gap-3 px-5 py-[18px]">
          <div class="flex items-baseline justify-between gap-3">
            <h2 class="m-0 text-[15px] font-bold">Lines</h2>
            <span v-if="errors.lines" class="text-xs font-medium text-note-error-text">{{ errors.lines }}</span>
          </div>
          <div class="overflow-x-auto">
            <table class="erp-table [&_td]:px-2.5 [&_th]:px-2.5">
              <thead>
                <tr v-if="editable">
                  <th>#</th>
                  <th>Item</th>
                  <th class="num">Qty</th>
                  <th>UOM</th>
                  <th class="num">Unit price</th>
                  <th class="num">Disc %</th>
                  <th>Tax</th>
                  <th class="num">Amount</th>
                  <th aria-label="Remove" />
                </tr>
                <tr v-else>
                  <th>Item</th>
                  <th>Ordered</th>
                  <th class="num">Delivered</th>
                  <th class="num">Invoiced</th>
                  <th class="num">Balance</th>
                  <th class="num">Unit price</th>
                  <th>Tax</th>
                  <th class="num">Amount</th>
                </tr>
              </thead>
              <tbody>
                <template v-if="editable">
                  <tr v-if="!form.lines.length">
                    <td colspan="9" class="text-center text-erp-muted">No items yet. Click Add item to pick from Master Data.</td>
                  </tr>
                  <template v-for="(l, i) in form.lines" :key="l.key">
                    <template v-if="l.kind === 'package'">
                      <tr data-tour="so:line">
                        <td class="text-erp-muted">{{ i + 1 }}</td>
                        <td>
                          <div class="flex items-center gap-2 font-bold whitespace-nowrap">{{ l.code }} <StatusChip status="DRAFT" label="Package" group="draft" /></div>
                          <div class="text-xs text-erp-muted">{{ l.name }}</div>
                        </td>
                        <td class="num w-[90px] min-w-[76px]">
                          <input v-model="l.qty" class="erp-cell min-w-[60px]" inputmode="numeric" :aria-invalid="Boolean(errors[`lines[${i}].qty`])" :aria-label="`Sets, line ${i + 1}`" />
                        </td>
                        <td>{{ l.uomCode }}</td>
                        <td class="num">{{ formatMoney(l.price) }}</td>
                        <td class="num text-erp-muted">—</td>
                        <td class="whitespace-nowrap">{{ l.taxName }}</td>
                        <td class="num"><MoneyText :value="previews[i]?.amount ?? null" /></td>
                        <td class="w-8">
                          <button type="button" class="flex h-7 w-7 items-center justify-center rounded-md border-0 bg-transparent text-erp-muted hover:bg-erp-head" :aria-label="`Remove line ${i + 1}`" @click="removeLine(l.key)">
                            <X :size="14" />
                          </button>
                        </td>
                      </tr>
                      <tr v-for="p in packageParts(l)" :key="`${l.key}-${p.itemCode}`" class="text-xs text-erp-muted">
                        <td />
                        <td class="pl-6">{{ p.itemCode }} · {{ p.itemName }}</td>
                        <td class="num">{{ formatQty(p.total) }}</td>
                        <td>{{ p.uomCode }}</td>
                        <td class="num">{{ formatPrice(p.unitPrice) }}</td>
                        <td colspan="2" />
                        <td class="num"><MoneyText :value="p.preview?.amount ?? null" /></td>
                        <td />
                      </tr>
                      <tr v-if="l.giftRule !== 'NONE' && l.gifts.length" class="text-xs">
                        <td />
                        <td class="pl-6" colspan="3">
                          <template v-if="l.giftRule === 'CHOOSE_ONE' && l.gifts.length > 1 && l.giftChoose === 1">
                            <label class="flex items-center gap-2">
                              <span class="font-semibold">Free gift</span>
                              <select
                                :value="l.giftItemCodes[0] ?? null"
                                class="erp-input h-8 w-auto text-xs"
                                :aria-invalid="Boolean(errors[`lines[${i}].giftItemCode`])"
                                :aria-label="`Free gift, line ${i + 1}`"
                                @change="toggleOrderGift(l, ($event.target as HTMLSelectElement).value)"
                              >
                                <option :value="null" disabled>Pick the gift</option>
                                <option v-for="g in l.gifts" :key="g.itemCode" :value="g.itemCode">{{ g.itemName }} ({{ g.itemCode }})</option>
                              </select>
                            </label>
                          </template>
                          <div v-else-if="l.giftRule === 'CHOOSE_ONE' && l.gifts.length > l.giftChoose" class="flex flex-col gap-1" role="group" :aria-label="`Free gifts, line ${i + 1}`">
                            <span class="font-semibold">Free gifts · choose {{ l.giftChoose }} ({{ l.giftItemCodes.length }} chosen)</span>
                            <label v-for="g in l.gifts" :key="g.itemCode" class="flex items-center gap-2">
                              <input
                                type="checkbox"
                                :checked="l.giftItemCodes.includes(g.itemCode)"
                                :disabled="!l.giftItemCodes.includes(g.itemCode) && l.giftItemCodes.length >= l.giftChoose"
                                @change="toggleOrderGift(l, g.itemCode)"
                              />
                              {{ g.itemName }} <span class="text-erp-muted">({{ g.itemCode }})</span>
                            </label>
                          </div>
                          <template v-else>
                            <span class="font-semibold">Free gift</span> · {{ l.giftRule === 'ALWAYS' ? l.gifts.map((g) => g.itemName).join(', ') : giftName(l) }}
                          </template>
                        </td>
                        <td class="num text-erp-muted" colspan="3">0.00 · leaves with the delivery</td>
                        <td class="num font-semibold text-chip-done-text">Free</td>
                        <td />
                      </tr>
                      <!-- Gift events (7 Dec 2026): their gifts come on top of the package's own, unless the customer does not want them. -->
                      <tr v-for="ev in l.events.filter(eventShown)" :key="`ev-${ev.code}`" class="text-xs">
                        <td />
                        <td class="pl-6" colspan="3">
                          <span class="font-semibold">Event gift · {{ ev.name }}</span>
                          <template v-if="!declinedOf(l, ev.code)"> · {{ eventGiftText(ev) || 'gift from the event' }}</template>
                          <div v-else class="mt-1 flex items-center gap-2">
                            <span class="text-erp-muted">Not taken because</span>
                            <input
                              v-model="declinedOf(l, ev.code)!.reason"
                              class="erp-input h-8 w-[260px] text-xs"
                              maxlength="200"
                              placeholder="The customer does not want it"
                              :aria-invalid="Boolean(errors[`lines[${i}].declinedEvents`]) && !declinedOf(l, ev.code)!.reason.trim()"
                              :aria-label="`Why the customer does not take ${ev.name}`"
                            />
                          </div>
                        </td>
                        <td class="num text-erp-muted" colspan="3">
                          <button v-if="!declinedOf(l, ev.code)" type="button" class="erp-link cursor-pointer border-0 bg-transparent p-0 text-xs" @click="declineEvent(l, ev)">Customer does not want it</button>
                          <button v-else type="button" class="erp-link cursor-pointer border-0 bg-transparent p-0 text-xs" @click="takeEvent(l, ev.code)">Give it after all</button>
                        </td>
                        <td class="num font-semibold" :class="declinedOf(l, ev.code) ? 'text-erp-muted line-through' : 'text-chip-done-text'">Free</td>
                        <td />
                      </tr>
                      <tr v-if="lineErrors(i).length">
                        <td />
                        <td colspan="8" class="!pt-0 text-xs text-note-error-text">{{ lineErrors(i).join(' ') }}</td>
                      </tr>
                    </template>
                    <template v-else>
                    <tr data-tour="so:line">
                      <td class="text-erp-muted">{{ i + 1 }}</td>
                      <td>
                        <div class="font-bold whitespace-nowrap">{{ l.item.code }}</div>
                        <div class="text-xs text-erp-muted">{{ l.item.name }}</div>
                      </td>
                      <td data-tour="so:qty" class="num w-[90px] min-w-[76px]">
                        <input v-model="l.qty" class="erp-cell min-w-[60px]" inputmode="decimal" :aria-invalid="Boolean(errors[`lines[${i}].qty`])" :aria-label="`Quantity, line ${i + 1}`" />
                      </td>
                      <td>{{ l.item.uomCode }}</td>
                      <td data-tour="so:price" class="num w-[110px] min-w-[96px]">
                        <template v-if="salesFlow.fixedPrices">{{ l.unitPrice ? formatPrice(l.unitPrice) : '—' }}</template>
                        <input v-else v-model="l.unitPrice" class="erp-cell min-w-[80px]" inputmode="decimal" :aria-invalid="Boolean(errors[`lines[${i}].unitPrice`])" :aria-label="`Unit price, line ${i + 1}`" />
                      </td>
                      <td class="num w-[70px] min-w-[64px]">
                        <template v-if="salesFlow.fixedPrices">{{ l.discountPct || '—' }}</template>
                        <input v-else v-model="l.discountPct" class="erp-cell min-w-[48px]" inputmode="decimal" placeholder="0" :aria-invalid="Boolean(errors[`lines[${i}].discountPct`])" :aria-label="`Discount %, line ${i + 1}`" />
                      </td>
                      <td class="whitespace-nowrap">{{ l.item.taxName }}</td>
                      <td class="num"><MoneyText :value="previews[i]?.amount ?? null" /></td>
                      <td class="w-8">
                        <button type="button" class="flex h-7 w-7 items-center justify-center rounded-md border-0 bg-transparent text-erp-muted hover:bg-erp-head" :aria-label="`Remove line ${i + 1}`" @click="removeLine(l.key)">
                          <X :size="14" />
                        </button>
                      </td>
                    </tr>
                    <tr>
                      <td />
                      <td data-tour="so:line-note" colspan="8" class="!pt-0 text-xs" :class="lineNote(l) ? 'text-attention' : 'text-erp-muted'">
                        {{ lineHint(l) }}{{ lineNote(l) }}
                        <span v-for="m in lineErrors(i)" :key="m" class="ml-2 text-note-error-text">{{ m }}</span>
                      </td>
                    </tr>
                    </template>
                  </template>
                  <template v-for="(v, i) in form.vouchers" :key="v.key">
                    <tr data-tour="so:voucher" :data-filled="v.voucherNo.trim() && Number(v.amount) > 0 ? 'true' : 'false'">
                      <td class="text-erp-muted">{{ form.lines.length + i + 1 }}</td>
                      <td>
                        <!-- The code on top, the description under it, as on the released order (client, 14 Dec 2026). -->
                        <template v-if="salesFlow.voucherControl">
                          <div class="flex items-center gap-2"><StatusChip status="DRAFT" :label="v.kind === 'REBATE' ? 'Cash rebate' : 'Voucher'" group="draft" /><span class="font-bold">{{ v.voucherNo }}</span></div>
                          <select v-if="!v.amount || vouchersFor(v).some((x) => x.voucherNo === v.voucherNo)" :value="v.voucherNo" class="erp-input mt-1 h-8 min-w-[220px] text-xs" :aria-invalid="Boolean(errors[`vouchers[${i}].voucherNo`])" :aria-label="`${v.kind === 'REBATE' ? 'Cash rebate' : 'Voucher'}, line ${form.lines.length + i + 1}`" @change="pickVoucher(v, ($event.target as HTMLSelectElement).value)">
                            <option value="" disabled>{{ vouchersFor(v).length ? (v.kind === 'REBATE' ? 'Pick a cash rebate' : 'Pick a voucher') : (v.kind === 'REBATE' ? 'No cash rebate is running' : 'No voucher is running') }}</option>
                            <option v-for="x in vouchersFor(v)" :key="x.voucherNo" :value="x.voucherNo" :disabled="!x.usable" :title="x.why ?? undefined">{{ x.voucherNo }} · {{ x.description }} · RM {{ formatMoney(x.amount) }}{{ x.why ? ` — ${x.why}` : '' }}</option>
                          </select>
                          <div v-if="v.description" class="text-xs text-erp-muted">{{ v.description }}</div>
                          <select v-if="packageChoices(v).length > 1" v-model="v.packageCode" class="erp-input mt-1 h-8 min-w-[220px] text-xs" :aria-invalid="Boolean(errors[`vouchers[${i}].packageCode`])" :aria-label="`Package it comes off, line ${form.lines.length + i + 1}`">
                            <option :value="null" disabled>Pick the package it comes off</option>
                            <option v-for="p in packageChoices(v)" :key="p" :value="p">{{ p }}</option>
                          </select>
                          <div v-else-if="v.packageCode" class="text-xs text-erp-muted">off {{ v.packageCode }}</div>
                        </template>
                        <template v-else>
                        <div class="flex items-center gap-2"><StatusChip status="DRAFT" label="Voucher" group="draft" /><input v-model="v.voucherNo" class="erp-cell min-w-[220px] text-left!" maxlength="30" placeholder="Voucher no." :aria-invalid="Boolean(errors[`vouchers[${i}].voucherNo`])" :aria-label="`Voucher number, line ${form.lines.length + i + 1}`" /></div>
                        <input v-model="v.description" class="erp-cell mt-1 w-full min-w-[220px] text-left!" maxlength="100" placeholder="Description" :aria-label="`Voucher description, line ${form.lines.length + i + 1}`" />
                        </template>
                      </td>
                      <td class="num">1</td>
                      <td />
                      <td class="num w-[110px] min-w-[96px]">
                        <template v-if="salesFlow.voucherControl">{{ v.amount ? formatMoney(v.amount) : '—' }}</template>
                        <input v-else v-model="v.amount" class="erp-cell min-w-[80px]" inputmode="decimal" placeholder="Amount" :aria-invalid="Boolean(errors[`vouchers[${i}].amount`])" :aria-label="`Voucher amount, line ${form.lines.length + i + 1}`" />
                      </td>
                      <td class="num text-erp-muted">—</td>
                      <td class="whitespace-nowrap">
                        <template v-if="v.packageCode">{{ lineTaxes.get(voucherTax(v) ?? '')?.name ?? '—' }}</template>
                        <select v-else-if="lineTaxes.size > 1" v-model="v.taxCode" class="erp-input h-8 w-auto text-xs" :aria-invalid="Boolean(errors[`vouchers[${i}].taxCode`])" :aria-label="`Tax the voucher lowers, line ${form.lines.length + i + 1}`">
                          <option :value="null" disabled>Pick the tax</option>
                          <option v-for="[code, t] in lineTaxes" :key="code" :value="code">{{ t.name }}</option>
                        </select>
                        <template v-else>{{ [...lineTaxes.values()][0]?.name ?? '—' }}</template>
                      </td>
                      <td class="num">{{ voucherPreviews[i]?.preview ? `−${formatMoney(voucherPreviews[i]!.preview!.amount)}` : '—' }}</td>
                      <td class="w-8">
                        <button type="button" class="flex h-7 w-7 items-center justify-center rounded-md border-0 bg-transparent text-erp-muted hover:bg-erp-head" :aria-label="`Remove voucher ${v.voucherNo || i + 1}`" @click="removeVoucher(v.key)">
                          <X :size="14" />
                        </button>
                      </td>
                    </tr>
                    <tr>
                      <td />
                      <td colspan="8" class="!pt-0 text-xs text-erp-muted">
                        {{ v.packageCode ? `Comes off ${v.packageCode} before tax.` : 'Lowers the amount taxed.' }} The order's first invoice that covers it uses it; it never goes on a delivery order.
                        <span v-for="m in voucherErrors(i)" :key="m" class="ml-2 text-note-error-text">{{ m }}</span>
                      </td>
                    </tr>
                  </template>
                </template>

                <template v-else>
                  <template v-for="row in viewRows" :key="row.kind === 'line' ? row.line.id : row.key">
                  <tr v-if="row.kind === 'declined'" class="text-xs">
                    <td class="pl-6 text-erp-muted" colspan="8">Event gift not taken · {{ row.event.name }}: {{ row.event.reason }}</td>
                  </tr>
                  <tr v-else-if="row.kind === 'package'">
                    <td>
                      <div class="flex items-center gap-2 font-bold whitespace-nowrap">{{ row.pkg.code }} <StatusChip status="DRAFT" label="Package" group="draft" /></div>
                      <div class="text-xs text-erp-muted">{{ row.pkg.name }}</div>
                    </td>
                    <td class="erp-num">{{ formatQty(row.pkg.qty) }} {{ row.pkg.uomCode }}</td>
                    <td colspan="3" />
                    <td class="num">{{ formatMoney(row.pkg.price) }}</td>
                    <td class="whitespace-nowrap">{{ row.taxName }}</td>
                    <td class="num"><MoneyText :value="row.amount" /></td>
                  </tr>
                  <tr v-else :key="row.line.id" :class="{ 'text-xs': row.sub }">
                    <td :class="{ 'pl-6': row.sub }">
                      <template v-if="row.sub">
                        <span class="font-semibold">{{ row.line.itemCode }}</span> · {{ row.line.itemName }}
                        <span v-if="row.line.lineKind === 'GIFT'" class="font-semibold text-chip-done-text"> · {{ row.line.giftEvent ? `event gift (${row.line.giftEvent.name})` : 'free gift' }}</span>
                      </template>
                      <template v-else>
                        <div class="font-bold whitespace-nowrap">{{ row.line.itemCode }}</div>
                        <div class="text-xs text-erp-muted">{{ row.line.itemName }}<template v-if="row.line.isBuyToOrder"> · buy to order</template></div>
                      </template>
                      <div v-if="row.line.purchase" class="text-xs" :class="row.line.purchase.state === 'NO_PO' || row.line.purchase.state === 'PO_CANCELLED' ? 'text-attention' : row.line.purchase.state === 'RECEIVED' ? 'text-chip-done-text' : 'text-erp-muted'">{{ row.line.purchase.label }}</div>
                    </td>
                    <td class="erp-num">{{ formatQty(row.line.orderedQty) }} {{ row.line.uomCode }}</td>
                    <td class="num">{{ formatQty(row.line.deliveredQty) }}</td>
                    <td class="num">{{ formatQty(row.line.invoicedQty) }}</td>
                    <td class="num font-bold text-mod-accent">{{ formatQty(row.line.balanceQty) }}</td>
                    <td class="num">
                      {{ formatPrice(row.line.unitPrice) }}
                      <div v-if="Number(row.line.discountPct)" class="text-xs text-erp-muted">less {{ Number(row.line.discountPct) }}%</div>
                    </td>
                    <td class="whitespace-nowrap">{{ row.sub ? '' : row.line.taxName }}</td>
                    <td class="num">
                      <span v-if="row.line.lineKind === 'GIFT'" class="font-semibold text-chip-done-text">Free</span>
                      <MoneyText v-else :value="row.line.amount" />
                    </td>
                  </tr>
                  </template>
                  <tr v-for="(v, vi) in order?.vouchers ?? []" :key="`${v.voucherNo}-${vi}`">
                    <td>
                      <!-- The code on top, the description under it (client, 14 Dec 2026). -->
                      <div class="flex flex-wrap items-center gap-x-2 font-bold"><StatusChip status="DRAFT" :label="v.kind === 'REBATE' ? 'Cash rebate' : 'Voucher'" group="draft" /> {{ v.voucherNo }}</div>
                      <div class="text-xs text-erp-muted">{{ v.description }}<template v-if="v.packageCode"> · off {{ v.packageCode }}</template><template v-if="v.invoiceNo"> · used on {{ v.invoiceNo }}</template></div>
                    </td>
                    <td class="erp-num">1</td>
                    <td colspan="3" />
                    <td class="num">−{{ formatMoney(v.amount) }}</td>
                    <td class="whitespace-nowrap">{{ v.taxName }}</td>
                    <td class="num">−{{ formatMoney(v.amount) }}</td>
                  </tr>
                </template>
              </tbody>
            </table>
          </div>
          <div v-if="editable" class="flex gap-2">
            <button type="button" data-tour="action:add-item" class="erp-btn erp-btn-secondary" @click="openPicker"><Plus :size="14" aria-hidden="true" />Add item</button>
            <button type="button" data-tour="action:add-package" class="erp-btn erp-btn-secondary" @click="packagePickerOpen = true"><Gift :size="14" aria-hidden="true" />Add package</button>
            <button type="button" data-tour="action:add-voucher" class="erp-btn erp-btn-secondary" :disabled="!form.lines.length" @click="addVoucher('VOUCHER')"><Ticket :size="14" aria-hidden="true" />Add voucher</button>
            <button v-if="salesFlow.voucherControl" type="button" class="erp-btn erp-btn-secondary" :disabled="!orderPackages.length" title="Cash rebates come off a package" @click="addVoucher('REBATE')"><Ticket :size="14" aria-hidden="true" />Add cash rebate</button>
          </div>
          <!-- Gifts on the order amount (8 Dec 2026): worked out by the server on every save. -->
          <div v-if="amountGiftEvents.length || order?.amountGifts?.next" class="flex flex-col gap-2 rounded-lg border border-erp-border px-3.5 py-3 text-[13px]">
            <div class="font-semibold">Gifts on the order amount</div>
            <div v-for="ev in amountGiftEvents" :key="`amt-${ev.code}`" class="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <span class="font-semibold text-chip-done-text">Free</span>
              <span>
                <span class="font-semibold">{{ ev.name }}</span>
                <template v-if="!amountDeclined(ev.code)">
                  · {{ amountGiftLines.filter((x) => x.giftEvent!.code === ev.code).map((x) => `${formatQty(x.orderedQty)} × ${x.itemName}`).join(', ') || 'given on save' }}
                </template>
              </span>
              <template v-if="editable">
                <template v-if="amountDeclined(ev.code)">
                  <span class="text-erp-muted">Not taken because</span>
                  <input
                    v-model="amountDeclined(ev.code)!.reason"
                    class="erp-input h-8 w-[260px] text-xs"
                    maxlength="200"
                    placeholder="The customer does not want it"
                    :aria-invalid="Boolean(errors.declinedEvents) && !amountDeclined(ev.code)!.reason.trim()"
                    :aria-label="`Why the customer does not take ${ev.name}`"
                  />
                  <button type="button" class="erp-link cursor-pointer border-0 bg-transparent p-0 text-xs" @click="takeAmountGift(ev.code)">Give it after all</button>
                </template>
                <button v-else type="button" class="erp-link cursor-pointer border-0 bg-transparent p-0 text-xs" @click="declineAmountGift(ev)">Customer does not want it</button>
              </template>
              <span v-else-if="amountDeclined(ev.code)" class="text-erp-muted">Not taken: {{ amountDeclined(ev.code)!.reason }}</span>
            </div>
            <p v-if="errors.declinedEvents" class="m-0 text-xs font-medium text-note-error-text" role="alert">{{ errors.declinedEvents }}</p>
            <p v-if="editable && order?.amountGifts?.next" class="m-0 text-xs text-erp-muted">{{ order.amountGifts.next.text }}</p>
            <p v-if="editable" class="m-0 text-xs text-erp-muted">Worked out from the order's amount each time it is saved.</p>
          </div>
          <NoticeBanner v-if="order?.preOrder.isPreOrder" :kind="order.preOrder.stockArrived ? 'info' : 'warning'" data-tour="so:pre-order">
            <strong>{{ order.preOrder.label }}.</strong>
            Short at release: {{ order.preOrder.shortAtRelease }}.
            {{ order.preOrder.stockArrived ? 'Everything still to deliver is in stock now: carry on as usual.' : 'The whole order waits for stock.' }}
          </NoticeBanner>
          <NoticeBanner v-else-if="order?.stock.releaseNote" kind="warning">
            {{ order.stock.releaseNote }}
          </NoticeBanner>
          <NoticeBanner v-else-if="editable && order?.stock.draftWarning" kind="warning" data-tour="so:stock-note">
            Stock now: {{ order.stock.draftWarning }}.
            {{ order.preOrder.willBe ? 'The order will be released as a pre-order, as a whole.' : 'Short stock only warns; the order can still be released.' }}
          </NoticeBanner>
        </section>

        <!-- S12 · Credit check failed -->
        <section v-if="showCreditFailed && order && credit" data-tour="so:approval" class="flex flex-col gap-4 rounded-xl border-2 border-note-error-border bg-erp-card px-5 py-[18px]">
          <div>
            <h2 class="m-0 text-[15px] font-bold text-note-error-text">Credit check did not pass</h2>
            <p class="m-0 mt-0.5 text-xs text-erp-muted">{{ order.customer.name }} ({{ order.customer.code }}) · {{ order.docNo }} · checked {{ credit.scope === 'BRANCH' ? 'per branch' : 'group-wide' }}</p>
          </div>
          <table class="erp-table">
            <thead>
              <tr><th>Check</th><th class="num">Limit</th><th class="num">Now</th><th class="num">This order</th><th class="num">After</th><th>Result</th></tr>
            </thead>
            <tbody>
              <tr>
                <td class="font-semibold">Credit limit</td>
                <td class="num">{{ credit.creditLimit ? formatMoney(credit.creditLimit) : 'No limit' }}</td>
                <td class="num">{{ formatMoney((Number(credit.owed) + Number(credit.otherOpen)).toFixed(2)) }}</td>
                <td class="num">{{ formatMoney(credit.thisDocument) }}</td>
                <td class="num">{{ formatMoney(credit.exposureAfter) }}</td>
                <td :class="Number(credit.overCredit) > 0 ? 'font-semibold text-note-error-text' : 'text-chip-done-text'">
                  {{ Number(credit.overCredit) > 0 ? `Over by ${formatMoney(credit.overCredit)}` : 'Within limit' }}
                </td>
              </tr>
              <tr>
                <td class="font-semibold">Overdue limit</td>
                <td class="num">{{ credit.overdueLimit ? formatMoney(credit.overdueLimit) : 'No limit' }}</td>
                <td class="num">{{ formatMoney(credit.overdue) }}</td>
                <td class="num">—</td>
                <td class="num">{{ formatMoney(credit.overdue) }}</td>
                <td :class="Number(credit.overOverdue) > 0 ? 'font-semibold text-note-error-text' : 'text-chip-done-text'">
                  {{ Number(credit.overOverdue) > 0 ? `Over by ${formatMoney(credit.overOverdue)}` : 'Within limit' }}
                </td>
              </tr>
            </tbody>
          </table>
          <p class="m-0 text-[13px]">
            <template v-if="order.credit.blocked">Policy for <strong>Sales Order</strong>: block. This order cannot be released; reduce it or ask Finance.</template>
            <template v-else>Policy for <strong>Sales Order</strong>: require approval. </template>
            <RouterLink to="/sales/settings/credit-control" class="erp-link">See credit control policy</RouterLink>
          </p>
          <p v-if="priceNeedsApproval && !order.credit.blocked" class="m-0 text-[13px]">Also: {{ order.price.reason }}. The Sales Manager decides the price in the same request.</p>
          <template v-if="!order.credit.blocked && can('requestApproval')">
            <FormField label="Reason for the approver" :error="reasonError" for="so-reason">
              <textarea id="so-reason" v-model="reason" rows="3" class="erp-input h-auto py-2" maxlength="1000" :aria-invalid="Boolean(reasonError)" />
            </FormField>
            <p class="m-0 text-xs text-erp-muted">
              Send to {{ roleLabel(order.credit.approverRole ?? 'SALES_MANAGER') }}. Release stays blocked until it is approved. If the order is cancelled, the request is withdrawn automatically.
            </p>
            <div class="flex justify-end gap-2">
              <button type="button" class="erp-btn erp-btn-secondary" @click="backToEdit">Back to edit</button>
              <button type="button" class="erp-btn erp-btn-secondary" @click="keepAsDraft">Keep as draft</button>
              <button type="button" data-tour="action:request-approval" class="erp-btn erp-btn-primary" :disabled="saving" @click="requestApproval">Request approval</button>
            </div>
          </template>
        </section>

        <!-- The price range (phase 5): a price outside it needs the Sales Manager before release -->
        <section v-if="showPricePanel && order" data-tour="so:approval" class="flex flex-col gap-3 rounded-xl border-2 border-note-warn-border bg-erp-card px-5 py-[18px]">
          <div>
            <h2 class="m-0 text-[15px] font-bold text-note-warn-text">Price needs approval</h2>
            <p class="m-0 mt-0.5 text-xs text-erp-muted">
              {{ order.price.reason }}. A price more than {{ Number(order.price.range?.belowPct) }}% below or {{ Number(order.price.range?.abovePct) }}% above the customer's price list
              needs the Sales Manager's approval before the order can be released.
            </p>
          </div>
          <template v-if="can('requestApproval')">
            <FormField label="Reason for the approver" :error="reasonError" for="so-price-reason">
              <textarea id="so-price-reason" v-model="reason" rows="2" class="erp-input h-auto py-2" maxlength="1000" :aria-invalid="Boolean(reasonError)" />
            </FormField>
            <div class="flex justify-end gap-2">
              <button type="button" class="erp-btn erp-btn-secondary" @click="backToEdit">Back to edit</button>
              <button type="button" data-tour="action:request-approval" class="erp-btn erp-btn-primary" :disabled="saving" @click="requestApproval">Request approval</button>
            </div>
          </template>
        </section>

        <!-- A revision after booking or with a price change (phase 5) needs the Sales Manager before release -->
        <section v-if="showRevisionPanel && order" data-tour="so:approval" class="flex flex-col gap-3 rounded-xl border-2 border-note-warn-border bg-erp-card px-5 py-[18px]">
          <div>
            <h2 class="m-0 text-[15px] font-bold text-note-warn-text">Revision needs approval</h2>
            <p class="m-0 mt-0.5 text-xs text-erp-muted">{{ order.revisions.approvalReason }}. The Sales Manager approves it before the order goes out again.</p>
          </div>
          <template v-if="can('requestApproval')">
            <FormField label="Reason for the approver" :error="reasonError" for="so-revision-reason">
              <textarea id="so-revision-reason" v-model="reason" rows="2" class="erp-input h-auto py-2" maxlength="1000" :aria-invalid="Boolean(reasonError)" />
            </FormField>
            <div class="flex justify-end gap-2">
              <button type="button" class="erp-btn erp-btn-secondary" @click="backToEdit">Back to edit</button>
              <button type="button" data-tour="action:request-approval" class="erp-btn erp-btn-primary" :disabled="saving" @click="requestApproval">Request approval</button>
            </div>
          </template>
        </section>

        <ActivityList v-if="order" :items="order.activity.filter((a) => a.action !== 'stock_warning')" />
      </div>

      <!-- Right panel -->
      <aside class="flex flex-col gap-4">
        <SideCard data-tour="so:totals" title="Totals (MYR)">
          <div v-if="totals" class="flex flex-col text-[13px]">
            <div class="flex justify-between gap-3 py-[5px]"><span class="text-erp-muted">Subtotal</span><MoneyText :value="totals.subtotal" /></div>
            <div class="flex justify-between gap-3 py-[5px]"><span class="text-erp-muted">Discount</span><MoneyText :value="totals.discountTotal" /></div>
            <div v-if="Number(totals.voucherTotal)" class="flex justify-between gap-3 py-[5px]"><span class="text-erp-muted">Vouchers</span><span class="erp-num">−{{ formatMoney(totals.voucherTotal!) }}</span></div>
            <div v-for="t in totals.taxLines" :key="t.code" class="flex justify-between gap-3 py-[5px]"><span class="text-erp-muted">Tax ({{ t.name }})</span><MoneyText :value="t.amount" /></div>
            <div v-if="!totals.taxLines.length" class="flex justify-between gap-3 py-[5px]"><span class="text-erp-muted">Tax</span><MoneyText value="0.00" /></div>
            <div class="flex justify-between gap-3 border-b border-erp-row py-[5px]"><span class="text-erp-muted">Rounding</span><MoneyText :value="totals.rounding" /></div>
            <div class="flex justify-between gap-3 pt-2 text-lg font-bold"><span>Total</span><MoneyText :value="totals.total" /></div>
          </div>
        </SideCard>

        <SideCard v-if="order && credit" data-tour="so:credit" :title="order.credit.live ? 'Credit now' : 'Credit at save'">
          <template #chip><StatusChip :status="creditChip.status" :label="creditChip.label" :group="creditChip.group" /></template>
          <div v-if="bar" class="flex h-2 overflow-hidden rounded bg-erp-track">
            <div class="h-full bg-erp-muted" :style="{ width: `${bar.before}%` }" />
            <div class="h-full bg-mod-primary" :style="{ width: `${bar.mine}%` }" />
          </div>
          <div class="flex flex-col text-[13px] erp-num">
            <div class="flex justify-between gap-3"><span>Owed before</span><span>{{ formatRm((Number(credit.owed) + Number(credit.otherOpen)).toFixed(2)) }}</span></div>
            <div class="flex justify-between gap-3"><span>This order</span><span>{{ formatRm(credit.thisDocument) }}</span></div>
            <div class="flex justify-between gap-3"><span>Limit</span><span>{{ credit.creditLimit ? formatRm(credit.creditLimit) : 'No limit' }}</span></div>
            <div v-if="credit.headroom !== null" class="flex justify-between gap-3 font-bold" :class="Number(credit.headroom) < 0 ? 'text-note-error-text' : 'text-chip-done-text'">
              <span>{{ Number(credit.headroom) < 0 ? 'Over by' : 'Headroom left' }}</span><span>{{ formatRm(Math.abs(Number(credit.headroom)).toFixed(2)) }}</span>
            </div>
          </div>
          <p class="m-0 text-xs text-erp-muted">
            Checked {{ credit.scope === 'BRANCH' ? 'per branch' : 'group-wide' }} · overdue {{ formatRm(credit.overdue) }}<template v-if="credit.overdueLimit"> of {{ formatRm(credit.overdueLimit) }} limit</template>
          </p>
        </SideCard>

        <SideCard v-if="order?.revisions.history.length" data-tour="so:revisions" title="Revisions">
          <ol class="m-0 flex list-none flex-col gap-3 p-0 text-[13px]">
            <li v-for="h in order.revisions.history" :key="h.revisionNo" class="flex flex-col gap-0.5">
              <span class="flex items-baseline justify-between gap-2">
                <strong>Revision {{ h.revisionNo }}</strong>
                <button type="button" class="erp-link cursor-pointer border-0 bg-transparent p-0 text-xs text-erp-link" @click="shownRevision = shownRevision === h.revisionNo ? null : h.revisionNo">
                  {{ shownRevision === h.revisionNo ? 'Hide' : 'View' }}
                </button>
              </span>
              <span class="text-xs text-erp-muted">Revised {{ formatDateTime(h.revisedAt) }} by {{ h.revisedBy }}: “{{ h.reason }}”</span>
              <span v-if="h.changes" class="text-xs">Revision {{ h.revisionNo + 1 }} changed: {{ h.changes }}</span>
              <table v-if="shownRevision === h.revisionNo" class="erp-table mt-1 text-xs">
                <thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Amount</th></tr></thead>
                <tbody>
                  <tr v-for="l in h.lines" :key="l.lineNo">
                    <td>{{ l.itemCode }}</td>
                    <td class="num">{{ formatQty(l.qty) }}</td>
                    <td class="num">{{ formatPrice(l.unitPrice) }}</td>
                    <td class="num">{{ formatMoney(l.amount) }}</td>
                  </tr>
                  <tr><td colspan="3" class="font-semibold">Total</td><td class="num font-semibold">{{ formatMoney(h.total) }}</td></tr>
                </tbody>
              </table>
            </li>
          </ol>
        </SideCard>

        <SideCard v-if="order?.payments && order.payments.released" data-tour="so:payments" title="Payments">
          <template #chip><StatusChip :status="order.payments.status" :label="order.payments.label" :group="PAYMENT_GROUP[order.payments.status]" /></template>
          <div class="flex flex-col text-[13px] erp-num">
            <div v-if="Number(order.payments.cancelled ?? 0)" class="flex justify-between gap-3"><span class="text-erp-muted">Cancelled (cancel orders)</span><span>− {{ formatRm(order.payments.cancelled!) }}</span></div>
            <div class="flex justify-between gap-3"><span class="text-erp-muted">Verified</span><span>{{ formatRm(order.payments.verified) }}</span></div>
            <div v-if="Number(order.payments.waiting)" class="flex justify-between gap-3"><span class="text-erp-muted">Waiting for Account</span><span>{{ formatRm(order.payments.waiting) }}</span></div>
            <div class="flex justify-between gap-3 font-bold"><span>Still owed</span><span>{{ formatRm(order.payments.open) }}</span></div>
          </div>
          <ul v-if="order.payments.receipts.length" class="m-0 flex list-none flex-col gap-1 border-t border-erp-row p-0 pt-2 text-[13px]">
            <li v-for="p in order.payments.receipts" :key="p.id" class="flex items-center justify-between gap-2">
              <span class="min-w-0"><RouterLink :to="`/sales/receipts/${p.id}`" class="erp-link font-semibold">{{ p.docNo }}</RouterLink> <span class="text-erp-muted">· {{ p.kindLabel }} · {{ formatRm(p.amount) }}</span></span>
              <StatusChip :status="p.status" :label="p.statusLabel" :group="RECEIPT_GROUP[p.status]" />
            </li>
          </ul>
          <button v-if="order.payments.canRecord" type="button" data-tour="action:record-payment" class="erp-btn erp-btn-secondary justify-center" @click="receiptOpen = true"><Plus :size="14" aria-hidden="true" />Record payment</button>
          <p class="m-0 text-xs text-erp-muted">Only receipts Account has verified against the bank count as paid.</p>
        </SideCard>

        <LinkedDocs v-if="order && order.links.length" :docs="order.links" :route-of="docRoute" :flow-to="released ? `/sales/orders/${order.id}/flow` : null" />
      </aside>
    </div>

    <NewCustomerDialog v-model:visible="newCustomerOpen" @added="onCustomerAdded" />
    <ReceiptDialog v-model:visible="receiptOpen" :order="receiptFor" @saved="receiptSaved" />
    <ReasonDialog
      v-if="order"
      v-model:visible="reviseOpen"
      :title="`Revise ${order.docNo}?`"
      :message="`It goes back to draft as revision ${order.revisions.number + 1}, under the same number. Revision ${order.revisions.number} is kept to look at. After the installer is booked, or with a price change, the Sales Manager approves the revision before it goes out again.`"
      label="Why the order is revised"
      confirm-label="Start revision"
      :busy="saving"
      @confirm="revise"
    />
    <ItemPickerDialog
      v-model:visible="pickerOpen"
      :context="`${order?.docNo ?? 'New order'} · ${form.customer?.name ?? ''} · ${order?.branch.name ?? form.customer?.branchCode ?? ''}${order ? ` · price list ${order.priceList.name}` : ''}`"
      :customer-code="form.customer?.code ?? null"
      :branch-code="order?.branch.code ?? form.customer?.branchCode ?? null"
      :branch-name="order?.branch.name ?? 'this branch'"
      :on-lines="onLines"
      @add="addItems"
    />
    <PackagePickerDialog
      v-model:visible="packagePickerOpen"
      :context="`${order?.docNo ?? 'New order'}${form.customer ? ` · ${form.customer.name}` : ''}`"
      :doc-date="form.docDate || today"
      :terms-label="fieldForm ? 'Description' : 'Terms'"
      @add="addPackage"
    />
  </template>
</template>
