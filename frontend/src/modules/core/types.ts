/** Core API shapes (backend/src/core). Money and quantities arrive as strings. */

export interface CountPart {
  key: string
  label: string
  count: number
}

export interface CoreDashboardCard {
  key: string
  label: string
  to: string
  total: number
  parts: CountPart[]
  /** Extra line, e.g. "11 locations" on Warehouses */
  note?: string
}

export interface CoreRecentChange {
  at: string
  userName: string
  entityType: string
  entityId: string
  code: string | null
  message: string
}

/** A line under *Needs attention*: "<lead> <text>", the lead linking to the list to fix it in. */
export interface CoreAttention {
  key: string
  lead: string
  text: string
  to: string
}

export interface CoreDashboard {
  cards: CoreDashboardCard[]
  attention: CoreAttention[]
  recent: CoreRecentChange[]
}

// ── Where a record is used (record-usage check) ──

export interface UsageOpenDocument {
  module: string
  docType: string
  docTypeLabel: string
  docNo: string
  status: string
  statusLabel: string
}

export interface RecordUsage {
  documents: number
  open: UsageOpenDocument[]
  references: { module: string; label: string; count: number }[]
  modules: { module: string; documents: number; open: number }[]
}

export interface CoreActivity {
  id: string
  message: string
  comment: string | null
  userName: string
  at: string
}

// ── Items (C02, C03) ──

export type ItemStatus = 'ACTIVE' | 'BLOCKED' | 'DISCONTINUED'
export type ItemType = 'STOCK' | 'NON_STOCK' | 'SERVICE' | 'ASSET'
export type ItemAction = 'edit' | 'block' | 'activate' | 'discontinue' | 'delete'

export interface ItemListItem {
  id: string
  code: string
  name: string
  itemGroup: string
  type: ItemType
  typeLabel: string
  baseUom: string
  isPurchasable: boolean
  isSellable: boolean
  isBuyToOrder: boolean
  barcode: string | null
  preferredSupplier: { code: string; name: string } | null
  status: ItemStatus
  statusLabel: string
}

export interface Conversion {
  fromUom: string
  toUom: string
  /** "50" */
  factor: string
}

/** What the item form saves. */
export interface ItemInput {
  name: string
  /** A longer description beside the name (30 Nov 2026). */
  description: string | null
  itemGroup: string
  type: ItemType
  baseUom: string
  barcode: string | null
  einvoiceClassification: string | null
  isPurchasable: boolean
  isBuyToOrder: boolean
  purchaseUom: string | null
  purchaseTaxCode: string | null
  preferredSupplierCode: string | null
  reorderLevel: string | null
  packSize: string
  isSellable: boolean
  salesUom: string | null
  salesTaxCode: string | null
  standardCost: string | null
  /** A filter or part to change every so many months after installation (Service reminders). */
  serviceIntervalMonths: number | null
  /** Warranty in months from the installation (phase 5). */
  warrantyMonths: number | null
  /** Who is told before a unit's warranty ends (2 Dec 2026): ROLE:<code> or USER:<code>, and how many days before (empty: 30). */
  warrantyNotifyTo?: string | null
  warrantyNotifyDays?: number | null
  /** Off: no RFID tag (phase 5), so the warehouse system does not count it. */
  hasTag: boolean
  /** The picture shown when picking (phase 5): an uploaded file's id. */
  pictureId: string | null
  conversions: Conversion[]
}

export interface ItemDetail extends ItemInput {
  id: string
  code: string
  pictureUrl: string | null
  typeLabel: string
  baseUomName: string | null
  einvoiceClassificationName: string | null
  preferredSupplier: { id: string; code: string; name: string; shortName: string | null } | null
  conversions: (Conversion & { text: string })[]
  prices: { priceListId: string | null; priceListCode: string; priceListName: string; uomCode: string; unitPrice: string; validFrom: string }[]
  contractPrices: { supplierId: string | null; supplierCode: string; supplierName: string; unitPrice: string; validFrom: string; validTo: string | null }[]
  usage: RecordUsage
  activity: CoreActivity[]
  allowedActions: ItemAction[]
  refusals: Partial<Record<ItemAction, string>>
  canSeeCost: boolean
  status: ItemStatus
  statusLabel: string
  version: number
}

export interface ItemFormOptions {
  itemGroups: string[]
  /** What a new item of each group starts with (7 Dec 2026); null: no default. */
  itemGroupDefaults: Record<string, ItemGroupDefaults>
  uoms: { code: string; name: string; decimals: number }[]
  taxCodes: { code: string; name: string; type: string; rate: string }[]
  classifications: { code: string; name: string }[]
  /** Active package categories (Reference lists), for the package form. */
  packageCategories: string[]
  /** Who can be told before a unit's warranty ends (2 Dec 2026): roles and people. */
  notifyChoices: { value: string; label: string }[]
}

export interface SupplierOption {
  code: string
  name: string
  shortName: string | null
}

// ── Units of measure (C11) ──

export interface UomRow {
  id: string
  code: string
  name: string
  decimals: number
  isActive: boolean
  version: number
  baseOf: number
  conversions: number
}

export interface UomsData {
  units: UomRow[]
  conversions: { itemId: string | null; itemCode: string; itemName: string; text: string }[]
  canEdit: boolean
}

export interface UomDetail {
  id: string
  code: string
  name: string
  decimals: number
  isActive: boolean
  version: number
  usage: RecordUsage
  activeItems: string[]
  allowedActions: ('edit' | 'delete')[]
  refusals: { delete?: string; deactivate?: string }
}

// ── Customers (C04, C05) ──

export type CustomerStatus = 'ACTIVE' | 'PROSPECT' | 'BLOCKED'
export type CustomerAction = 'edit' | 'editCredit' | 'block' | 'activate' | 'delete' | 'complete'
export type IdType = 'BRN' | 'NRIC' | 'PASSPORT' | 'ARMY'

export interface CustomerListItem {
  id: string
  code: string
  name: string
  /** Added by a salesperson from an order, not yet completed by the office (phase 5). */
  toComplete: boolean
  category: string | null
  area: string | null
  branchCode: string
  agentName: string | null
  priceListName: string
  creditTerm: string
  creditLimit: string | null
  overdueLimit: string | null
  tin: string | null
  status: CustomerStatus
  statusLabel: string
}

/** What the customer form saves. */
export interface CustomerInput {
  name: string
  category: string | null
  area: string | null
  /** The address's postcode and state (7 Dec 2026); with the postcode list the postcode fills in the state and area */
  postcode?: string | null
  state?: string | null
  branchCode: string
  defaultAgentCode: string | null
  billingAddress: string | null
  deliveryAddress: string | null
  contactName: string | null
  email: string | null
  phone: string | null
  tin: string | null
  idType: IdType | null
  idNumber: string | null
  salesTaxNo: string | null
  serviceTaxNo: string | null
  einvoiceEmail: string | null
  taxMode: 'EXCLUSIVE' | 'INCLUSIVE'
  creditTermDays: number
  creditLimit: string | null
  overdueLimit: string | null
  creditScope: 'GROUP' | 'BRANCH' | null
  priceListCode: string
  /** Seen from every branch, not only its own (A7, FR-SEC-033) */
  visibleToAllBranches?: boolean
}

export interface CustomerDetail extends CustomerInput {
  id: string
  code: string
  isCash: boolean
  cameFromEnquiry: string | null
  /** Added by a salesperson from an order, not yet completed by the office (phase 5). */
  toComplete: boolean
  /** Who added it from an order and when, while it is still to complete. */
  addedFromOrder: { by: string; at: string } | null
  /** A salesperson's request to take this customer over, while the office decides (phase 5). */
  transfer: CustomerTransfer | null
  status: CustomerStatus
  statusLabel: string
  version: number
  branchName: string
  agentName: string | null
  priceListName: string
  eInvoiceGap: string | null
  usage: RecordUsage
  activity: CoreActivity[]
  allowedActions: CustomerAction[]
  refusals: Partial<Record<CustomerAction, string>>
}

export interface CustomerFormOptions {
  categories: string[]
  areas: string[]
  creditTerms: { days: number; name: string }[]
  branches: { code: string; name: string }[]
  agents: { code: string; name: string }[]
  priceLists: { code: string; name: string }[]
  idTypes: { value: IdType; label: string }[]
}

// ── Suppliers (C06, C07) ──

export type SupplierStatus = 'ACTIVE' | 'BLOCKED'
export type SupplierAction = 'edit' | 'editContracts' | 'block' | 'activate' | 'delete'

export interface SupplierListItem {
  id: string
  code: string
  name: string
  shortName: string | null
  category: string | null
  isWalkIn: boolean
  tin: string | null
  sstNo: string | null
  paymentTerm: string
  email: string | null
  status: SupplierStatus
  statusLabel: string
}

export interface ContractPriceInput {
  itemCode: string
  /** "2100.0000" */
  unitPrice: string
  validFrom: string
  validTo: string | null
}

/** What the supplier form saves. */
export interface SupplierInput {
  name: string
  shortName: string | null
  category: string | null
  isWalkIn: boolean
  contactName: string | null
  email: string | null
  phone: string | null
  address: string | null
  tin: string | null
  idType: IdType | null
  regNo: string | null
  sstNo: string | null
  serviceTaxNo: string | null
  einvoiceEmail: string | null
  paymentTermDays: number
  currency: string
  contractPrices: ContractPriceInput[]
}

export interface SupplierDetail extends Omit<SupplierInput, 'contractPrices'> {
  id: string
  code: string
  status: SupplierStatus
  statusLabel: string
  version: number
  contractPrices: (ContractPriceInput & { itemId: string | null; itemName: string; uomCode: string | null; isCurrent: boolean })[]
  eInvoiceGap: string | null
  usage: RecordUsage
  activity: CoreActivity[]
  allowedActions: SupplierAction[]
  refusals: Partial<Record<SupplierAction, string>>
}

export interface SupplierFormOptions {
  paymentTerms: { days: number; name: string }[]
  currencies: string[]
  idTypes: { value: IdType; label: string }[]
}

export interface PurchasableItemOption {
  code: string
  name: string
  baseUom: string
}

export type PriceListStatus = 'ACTIVE' | 'INACTIVE'
export type PriceListAction = 'edit' | 'deactivate' | 'activate' | 'delete'
/** current: the price today; waiting: starts later; earlier: history, replaced by a newer price. */
export type PriceState = 'current' | 'waiting' | 'earlier'

interface PriceListFields {
  name: string
  currency: string
  taxInclusive: boolean
  validFrom: string
  validTo: string | null
}

export interface PriceListListItem extends PriceListFields {
  id: string
  code: string
  isActive: boolean
  status: PriceListStatus
  statusLabel: string
  prices: number
  taxText: string
  customers: number
  usedBy: string
}

export interface PriceInput {
  itemCode: string
  uomCode: string
  unitPrice: string
  validFrom: string
}

/** What the C09 form saves: the list's fields and its prices from today on (earlier prices are history and stay). */
export interface PriceListInput extends PriceListFields {
  prices: PriceInput[]
}

export interface PriceListDetail extends PriceListFields {
  id: string
  code: string
  isActive: boolean
  status: PriceListStatus
  statusLabel: string
  version: number
  priceCount: number
  prices: (PriceInput & { itemId: string | null; itemName: string; state: PriceState; locked: boolean })[]
  customers: { id: string; code: string; name: string }[]
  documents: number
  activity: CoreActivity[]
  allowedActions: PriceListAction[]
  refusals: Partial<Record<PriceListAction, string>>
}

export interface SellableItemOption {
  code: string
  name: string
  baseUom: string
  units: string[]
}

export type TaxType = 'SALES_TAX' | 'SERVICE_TAX' | 'EXEMPT'
export type TaxCodeAction = 'edit' | 'newRate' | 'delete'
/** current: valid today; waiting: starts later; ended: closed by a newer rate. */
export type TaxPeriodState = 'current' | 'waiting' | 'ended'

export interface TaxCodeRow {
  code: string
  name: string
  type: TaxType
  typeLabel: string
  rate: string
  country: string
  validFrom: string
  validTo: string | null
  state: TaxPeriodState
  next: { rate: string; validFrom: string } | null
  buying: number
  selling: number
  isActive: boolean
}

export interface TaxCodesData {
  codes: TaxCodeRow[]
  canEdit: boolean
}

export interface TaxPeriod {
  id: string
  name: string
  rate: string
  validFrom: string
  validTo: string | null
  state: TaxPeriodState
  removable: boolean
}

export interface TaxCodeDetail {
  code: string
  name: string
  type: TaxType
  typeLabel: string
  country: string
  isActive: boolean
  version: number
  periods: TaxPeriod[]
  buying: number
  selling: number
  documents: number
  activity: CoreActivity[]
  allowedActions: TaxCodeAction[]
  refusals: { delete?: string; deactivate?: string }
}

export type ReferenceListKey = 'item-groups' | 'customer-categories' | 'areas' | 'credit-terms' | 'package-categories' | 'salesman-groups' | 'technician-groups'

/** What a new item of an item group starts with (7 Dec 2026); null: no default. */
export interface ItemGroupDefaults {
  defaultType: ItemType | null
  defaultCanBuy: boolean | null
  defaultPurchaseTax: string | null
  defaultCanSell: boolean | null
  defaultSalesTax: string | null
  defaultHasTag: boolean | null
}

/** What a technician group is for (28 Dec 2026): the sales order's option; COLLECT is Cash and Carry. */
export type TechnicianGroupKind = 'INSTALLATION' | 'DELIVERY' | 'COLLECT'

export interface ReferenceEntry {
  id: string
  name: string
  days?: number
  /** Areas only (3 Dec 2026): the short code document numbers carry */
  code?: string | null
  /** Technician groups only (7 Dec 2026): printed on the sales order */
  description?: string | null
  /** Technician groups only (28 Dec 2026): the order's option it is for */
  kind?: TechnicianGroupKind
  kindLabel?: string
  /** Package categories only (28 Dec 2026): the order of the tabs when picking a package */
  sortOrder?: number
  /** Item groups only (7 Dec 2026) */
  defaults?: ItemGroupDefaults
  defaultsText?: string
  isActive: boolean
  version: number
  usedBy: string
  refusals: { rename?: string; days?: string; delete?: string }
}

export interface ReferenceData {
  lists: Record<ReferenceListKey, ReferenceEntry[]>
  lookAlike: string | null
  canEdit: boolean
  /** Tax codes the item groups' defaults pick from */
  taxCodes: string[]
}

export interface WarehouseRow {
  id: string
  code: string
  name: string
  branchCode: string
  branch: string
  isActive: boolean
  version: number
  locations: { code: string; name: string; isActive: boolean }[]
}

export interface WarehousesData {
  warehouses: WarehouseRow[]
  branches: { code: string; name: string }[]
  canEdit: boolean
}

export interface WarehouseDetail {
  id: string
  code: string
  name: string
  branchCode: string
  isActive: boolean
  version: number
  usage: RecordUsage
  activity: CoreActivity[]
  allowedActions: ('edit' | 'delete')[]
  refusals: { delete?: string; deactivate?: string; branch?: string }
}

export type ImportKind = 'customers' | 'suppliers' | 'items' | 'prices' | 'packages'
/** After Check: new, update, unchanged or problem. After Load: added, updated, unchanged or problem. */
export type ImportRowStatus = 'new' | 'update' | 'unchanged' | 'problem' | 'added' | 'updated'

export interface ImportKindInfo {
  kind: ImportKind
  label: string
  columns: string[]
  display: { key: string; label: string; numeric?: boolean }[]
  note: string
}

export interface ImportAnswer {
  kind: ImportKind
  fileName: string
  columns: { key: string; label: string; numeric?: boolean }[]
  rows: { row: number; status: ImportRowStatus; code: string | null; display: Record<string, string>; result: string }[]
  notices: string[]
  problems: { headers: string[]; rows: string[][] }
  counts: Record<string, number>
  summary: string
}

// ── Packages (C15, C16; phase 5) ──

export type PackageStatus = 'SCHEDULED' | 'RUNNING' | 'ENDED'
export type GiftRule = 'NONE' | 'ALWAYS' | 'CHOOSE_ONE'
export type PackageAction = 'edit' | 'end' | 'delete' | 'duplicate'

interface PackageFields {
  id: string
  code: string
  name: string
  uomCode: string
  salesTaxCode: string
  priceListCode: string
  packagePrice: string
  giftRule: GiftRule
  /** Customer chooses: how many different gifts (7 Dec 2026); 1 otherwise. */
  giftChoose: number
  runsFrom: string
  runsUntil: string | null
  endedOn: string | null
  /** The tab it shows under when picking (phase 5). */
  category: string | null
  /** What it includes and its warranty terms, as customers read them. */
  terms: string | null
  pictureId: string | null
  pictureUrl: string | null
  status: PackageStatus
  statusLabel: string
  version: number
}

export interface PackageListItem extends PackageFields {
  itemsText: string
  normalValue: string
  saves: string | null
  giftText: string
  /** Sales orders that carry it. */
  orders: number
}

export interface PackageLineInput {
  itemCode: string
  qty: string
  uomCode: string
  /** Package items (30 Nov 2026): the warranty in months when sold in this package; null: the item's own. */
  warrantyMonths?: number | null
}

export interface PackageInput {
  name: string
  uomCode: string
  salesTaxCode: string
  priceListCode: string
  packagePrice: string
  giftRule: GiftRule
  giftChoose: number
  runsFrom: string
  runsUntil: string | null
  category: string | null
  terms: string | null
  pictureId: string | null
  items: PackageLineInput[]
  gifts: PackageLineInput[]
}

export interface PackageDetail extends PackageFields {
  giftRuleLabel: string
  normalValue: string
  saves: string | null
  priceWarning: string | null
  items: { itemId: string | null; itemCode: string; itemName: string; qty: string; uomCode: string; warrantyMonths: number | null; itemWarrantyMonths: number | null; listPrice: string | null; listValue: string; unitPrice: string | null; amount: string | null }[]
  gifts: { itemId: string | null; itemCode: string; itemName: string; qty: string; uomCode: string }[]
  activity: CoreActivity[]
  allowedActions: PackageAction[]
  refusals: Partial<Record<PackageAction, string>>
}

/** A salesperson asking to take over another salesperson's customer (phase 5). */
export interface CustomerTransfer {
  id: string
  customerId: string
  customerCode: string
  customerName: string
  fromAgentCode: string | null
  fromAgentName: string | null
  toAgentCode: string
  toAgentName: string
  toBranchCode: string
  reason: string
  status: 'PENDING' | 'APPROVED' | 'REJECTED'
  statusLabel: string
  decidedBy: string | null
  decidedAt: string | null
  decisionNote: string | null
  createdAt: string
  version: number
  allowedActions: ('approve' | 'reject')[]
}

/** A customer on file that looks like the one being added (phase 5): phone, name or address. */
export interface CustomerLookalike {
  id: string
  code: string
  name: string
  status: string
  branchCode: string
  agentName: string | null
  reasons: ('PHONE' | 'NAME' | 'ADDRESS')[]
  reasonText: string
  /** Same phone, or same name and address */
  same: boolean
}

/** C18 · Customer Settings: how this company keeps its customers (all off by default). */
export interface CustomerSettings {
  namesInCapitals: boolean
  malaysianPhones: boolean
  simpleCredit: boolean
  areaNotBranch: boolean
  /** Every new customer needs a postcode (7 Dec 2026) */
  postcodeRequired: boolean
  newCreditTermDays: number | null
  newCreditLimit: string | null
}

/** C26 · Postcodes (7 Dec 2026) */
export interface PostcodeRow {
  id: string
  postcode: string
  location: string
  state: string
  areaName: string
}

export interface PostcodesData {
  items: PostcodeRow[]
  total: number
  page: number
  pageSize: number
  areas: { name: string; isActive: boolean; postcodes: number }[]
  states: string[]
  allowedActions: ('edit' | 'import')[]
}

export interface PostcodeImportAnswer {
  counts: { rows: number; ready: number; added: number; updated: number; unchanged: number; problems: number }
  problems: { sheet: string; row: number; postcode: string; message: string }[]
  skippedSheets: string[]
  sheets: string[]
  /** Areas the file names that are not on the Areas list: added with the postcodes (7 Dec 2026) */
  newAreas: { name: string; code: string | null }[]
  loaded: boolean
}

export interface PostcodeLookup {
  found: boolean
  postcode?: string
  state?: string
  area?: string
  locations?: string[]
}

export interface CustomerSettingsView extends CustomerSettings {
  version: number
  creditTerms: { name: string; days: number }[]
  allowedActions: 'edit'[]
}

// ── Gift events (7 Dec 2026): extra gifts on top of a package's own, for an offer period ──

export type GiftEventAction = 'edit' | 'end' | 'delete'

interface GiftEventFields {
  id: string
  code: string
  name: string
  runsFrom: string
  runsUntil: string | null
  /** The last day an order can still pick it as its fair (7 Dec 2026) */
  validUntil?: string | null
  allPackages: boolean
  status: PackageStatus
  statusLabel: string
  version: number
  /** How it gives (8 Dec 2026): with each package set, or once when the order reaches minAmount */
  giftBy: GiftBy
  giftByLabel: string
  minAmount: string | null
  amountBasis: AmountBasis | null
  /** "RM 10,000.00 or more, before tax", or null */
  amountText: string | null
  /** Which orders (8 Dec 2026) */
  appliesTo: AppliesTo
  appliesToLabel: string
}

export type GiftBy = 'PACKAGE' | 'ORDER_AMOUNT'
export type AppliesTo = 'FAIR' | 'OTHER' | 'ALL'
export type AmountBasis = 'BEFORE_TAX' | 'WITH_TAX'

export interface GiftEventListItem extends GiftEventFields {
  giftsText: string
  packagesText: string
}

export interface GiftEventInput {
  name: string
  runsFrom: string
  runsUntil: string | null
  validUntil?: string | null
  allPackages: boolean
  packageCodes: string[]
  gifts: PackageLineInput[]
  giftBy: GiftBy
  appliesTo: AppliesTo
  minAmount: string | null
  amountBasis: AmountBasis | null
}

export interface GiftEventDetail extends GiftEventFields {
  gifts: { itemId: string | null; itemCode: string; itemName: string; qty: string; uomCode: string }[]
  packages: { id: string | null; code: string; name: string }[]
  activity: CoreActivity[]
  allowedActions: GiftEventAction[]
  refusals: Partial<Record<GiftEventAction, string>>
}

/** After a package is duplicated (28 Dec 2026): where the package it was copied from is listed, to add the copy too. */
export interface PackageCarryOver {
  copy: { id: string; code: string }
  from: { id: string; code: string; name: string; version: number; status: PackageStatus; statusLabel: string; canEnd: boolean }
  giftEvents: { code: string; name: string; statusLabel: string }[]
  vouchers: { code: string; name: string; typeLabel: string; statusLabel: string }[]
}
