/**
 * Everything Purchase (and later Sales) reads from Master Data goes through this interface.
 * Phase 1: PrismaMasterDataAdapter reads the local mdm_ seed tables.
 * Later: an HTTP adapter calls the real Master Data API — nothing that depends on this port changes.
 * READ ONLY: there are deliberately no write methods.
 *
 * Grows step by step as screens need more. Decimals are strings ("50.0000") so the port does not depend
 * on Prisma types — the later HTTP adapter will return the same shapes.
 */
export const MASTER_DATA_PORT = Symbol('MASTER_DATA_PORT');

export interface MdUser {
  id: string;
  tenantId: string;
  code: string;
  name: string;
  email: string;
  roles: string[];
  branchCodes: string[];
  department: string | null;
  /** "Store", "Admin" — shown next to the name on requests */
  jobTitle: string | null;
  /** A sales agent's salesman group (Core's list, 3 Dec 2026); null when not set. */
  salesGroup: string | null;
  isActive: boolean;
}

export interface MdBranch {
  code: string;
  name: string;
  isActive: boolean;
  /** The branch above it in the company's tree, or null for a top branch. */
  parentCode: string | null;
  /** What {BR} prints in document numbers and on printouts (1 Dec 2026); branches in one area may share it. */
  docPrefix: string | null;
}

/** The company a branch belongs to, as its documents print it (1 Dec 2026). */
export interface MdCompany {
  legalName: string;
  registrationNo: string | null;
  tin: string | null;
  salesTaxNo: string | null;
  serviceTaxNo: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  bankName: string | null;
  bankAccountNo: string | null;
  paymentNote: string | null;
  /** The branch's own address and contacts, printed in place of the company's when set. */
  branchAddress: string | null;
  branchPhone: string | null;
  branchEmail: string | null;
}

export interface MdSupplier {
  id: string;
  code: string;
  name: string;
  shortName: string | null;
  email: string | null;
  paymentTermDays: number;
  currency: string;
  isWalkIn: boolean;
  status: 'ACTIVE' | 'BLOCKED';
}

export interface MdItem {
  id: string;
  code: string;
  name: string;
  itemGroup: string;
  type: 'STOCK' | 'NON_STOCK' | 'SERVICE' | 'ASSET';
  uomCode: string;
  purchaseTaxCode: string;
  preferredSupplierCode: string | null;
  reorderLevel: string | null;
  packSize: string;
  isPurchasable: boolean;
  isBuyToOrder: boolean;
  isSellable: boolean;
  /** Sales unit (falls back to the base unit) and sales tax code, for Sales documents. */
  salesUomCode: string;
  salesTaxCode: string | null;
  barcode: string | null;
  /** For the estimated margin on sales documents. */
  standardCost: string | null;
  /** Service reminders (phase 5, F6): change every so many months after installation. Null: none. */
  serviceIntervalMonths: number | null;
  /** Warranty in months from the installation (phase 5). Null: none. */
  warrantyMonths: number | null;
  /** Off: no RFID tag (phase 5), so the warehouse system does not count it and it is never called short. */
  hasTag: boolean;
  /** The picture shown when picking (phase 5): an attachment id, or null. */
  pictureId: string | null;
  /** The item's longer description (30 Nov 2026), printed under it on the field sales invoice layout. */
  description: string | null;
  /** Who is told before a unit's warranty ends (2 Dec 2026): ROLE:<code> or USER:<code>, and how many days before (null: 30). */
  warrantyNotifyTo: string | null;
  warrantyNotifyDays: number | null;
  status: 'ACTIVE' | 'BLOCKED' | 'DISCONTINUED';
}

export interface MdPackageLine {
  itemCode: string;
  qty: string;
  uomCode: string;
  /** Package items (30 Nov 2026): the warranty in months when sold in this package; null or left out: the item's own. */
  warrantyMonths?: number | null;
}

/** Several items sold together at one price, with free gifts (Core C15, C16; phase 5). */
/** A gift event (7 Dec 2026): extra gifts, per set, for packages sold on an order dated inside its period. */
export interface MdGiftEvent {
  code: string;
  name: string;
  runsFrom: string;
  runsUntil: string | null;
  /** The last day an order can still pick it as its fair (7 Dec 2026); null: until runsUntil. */
  validUntil: string | null;
  /** True: every package; false: only those in packageCodes. */
  allPackages: boolean;
  packageCodes: string[];
  gifts: { itemCode: string; qty: string; uomCode: string }[];
  /**
   * How it gives (8 Dec 2026): PACKAGE, its gifts per set of the packages it is for; ORDER_AMOUNT, once, when the
   * order (or its packages, when not all) reaches minAmount, before tax or with tax.
   */
  giftBy: 'PACKAGE' | 'ORDER_AMOUNT';
  minAmount: string | null;
  amountBasis: 'BEFORE_TAX' | 'WITH_TAX' | null;
  /** Which orders (8 Dec 2026): FAIR orders, the OTHER orders, or ALL. */
  appliesTo: 'FAIR' | 'OTHER' | 'ALL';
}

export interface MdPackage {
  code: string;
  name: string;
  uomCode: string;
  salesTaxCode: string;
  /** Where the items' list prices come from, to spread the package price over them. */
  priceListCode: string;
  /** One set, before tax. */
  packagePrice: string;
  giftRule: 'NONE' | 'ALWAYS' | 'CHOOSE_ONE';
  /** CHOOSE_ONE: how many different gifts the customer picks (7 Dec 2026); 1 otherwise. */
  giftChoose: number;
  runsFrom: string;
  runsUntil: string | null;
  endedOn: string | null;
  /** The tab it shows under when picking (phase 5). */
  category: string | null;
  /** What it includes and its warranty terms, as customers read them. */
  terms: string | null;
  /** The picture shown when picking: an attachment id, or null. */
  pictureId: string | null;
  items: MdPackageLine[];
  gifts: MdPackageLine[];
}

export interface MdCustomer {
  id: string;
  code: string;
  name: string;
  tin: string | null;
  billingAddress: string | null;
  deliveryAddress: string | null;
  contactName: string | null;
  email: string | null;
  phone: string | null;
  category: string | null;
  area: string | null;
  /** The address's postcode and state (7 Dec 2026). */
  postcode: string | null;
  state: string | null;
  branchCode: string;
  defaultAgentCode: string | null;
  creditTermDays: number;
  /** null = no limit */
  creditLimit: string | null;
  overdueLimit: string | null;
  /** GROUP / BRANCH when the customer overrides Credit Control, else null */
  creditScope: string | null;
  priceListCode: string;
  taxMode: 'EXCLUSIVE' | 'INCLUSIVE';
  isCash: boolean;
  status: 'ACTIVE' | 'BLOCKED' | 'PROSPECT';
}

/** A customer as a list shows it: the customer, and whether the office still has to complete it (a salesperson added it). */
export type MdCustomerRow = MdCustomer & { toComplete: boolean };

export interface MdPriceList {
  code: string;
  name: string;
  currency: string;
  taxInclusive: boolean;
}

export interface MdPrice {
  priceListCode: string;
  itemCode: string;
  uomCode: string;
  /** before tax, "235.0000" */
  unitPrice: string;
}

export interface MdWarehouse {
  code: string;
  name: string;
  branchCode: string;
  isActive: boolean;
}

/** Rack / bin inside a warehouse (HQ-MAIN/B-03). Codes match WMS location codes. */
export interface MdLocation {
  code: string;
  name: string;
  warehouseCode: string;
  isActive: boolean;
}

export interface MdTaxCode {
  code: string;
  /** "SST 10%" */
  name: string;
  /** fraction: "0.1000" */
  rate: string;
}

export interface MdContractPrice {
  itemCode: string;
  supplierCode: string;
  unitPrice: string;
  validFrom: string;
  validTo: string | null;
}

export interface SearchOptions {
  q?: string;
  limit?: number;
}

export interface MasterDataPort {
  findUserByCode(tenantId: string, code: string): Promise<MdUser | null>;
  listUsers(tenantId: string): Promise<MdUser[]>;
  listBranches(tenantId: string): Promise<MdBranch[]>;
  /** The company's roles, for picking who is told (2 Dec 2026). */
  listRoles(tenantId: string): Promise<{ code: string; name: string }[]>;
  /** The company the branch belongs to, for printouts; null when the branch is not known. */
  findCompanyOfBranch(tenantId: string, branchCode: string): Promise<MdCompany | null>;
  /** The active areas (Core's reference list), by name: where a customer is or an order's goods go (1 Dec 2026). */
  listAreas(tenantId: string): Promise<string[]>;
  /** Customer Settings (C18) "Customers by area" is on: every customer needs an area, also one a salesperson adds (4 Dec 2026). */
  customerAreaRequired(tenantId: string): Promise<boolean>;
  /**
   * A postcode's state, area and place names from Core's postcode list (7 Dec 2026); null when the list does not have
   * it. `postcodeRequired`: Customer Settings ask every new customer for one.
   */
  findPostcode(tenantId: string, postcode: string): Promise<{ postcode: string; state: string; area: string; locations: string[] } | null>;
  customerPostcodeRequired(tenantId: string): Promise<boolean>;
  /** Core's technician groups (7 Dec 2026), inactive ones too: an order or a person may still have one. */
  listTechnicianGroups(tenantId: string): Promise<{ name: string; description: string | null; kind: string; isActive: boolean }[]>;
  /** Core's package categories in the company's order (28 Dec 2026): the tabs when picking a package. Inactive ones too. */
  listPackageCategoryOrder(tenantId: string): Promise<string[]>;
  /** Every area with its short code (3 Dec 2026), inactive ones too: a customer may still have one. */
  listAreaCodes(tenantId: string): Promise<{ name: string; code: string | null }[]>;
  /** The active salesman groups (Core's reference list), by name (3 Dec 2026). */
  listSalesGroups(tenantId: string): Promise<string[]>;
  /** All suppliers, or only the given codes. */
  listSuppliers(tenantId: string, codes?: string[]): Promise<MdSupplier[]>;
  /** Active items that Purchase may buy. */
  listPurchasableItems(tenantId: string): Promise<MdItem[]>;
  findSupplier(tenantId: string, code: string): Promise<MdSupplier | null>;
  /** Suppliers matching code or name; activeOnly hides BLOCKED ones. */
  searchSuppliers(tenantId: string, options: SearchOptions & { activeOnly?: boolean }): Promise<MdSupplier[]>;
  /** Items by code, whatever their status (so callers can explain why one cannot be used). */
  findItems(tenantId: string, codes: string[]): Promise<MdItem[]>;
  /** Active purchasable items matching code or name. */
  searchPurchasableItems(tenantId: string, options: SearchOptions): Promise<MdItem[]>;
  listWarehouses(tenantId: string, branchCode?: string): Promise<MdWarehouse[]>;
  listLocations(tenantId: string, warehouseCode?: string): Promise<MdLocation[]>;
  listTaxCodes(tenantId: string): Promise<MdTaxCode[]>;
  /** Contract prices valid on a date (YYYY-MM-DD). */
  listContractPrices(tenantId: string, filter: { supplierCode?: string; itemCodes?: string[]; onDate: string }): Promise<MdContractPrice[]>;

  // ── Sales ──
  findCustomer(tenantId: string, code: string): Promise<MdCustomer | null>;
  /** All customers, or only the given codes. */
  listCustomers(tenantId: string, codes?: string[]): Promise<MdCustomer[]>;
  /** The customer groups (categories) customers have, A to Z: a report's group filter, without reading every customer. */
  listCustomerGroupsInUse(tenantId: string): Promise<string[]>;
  /** The codes of the customers in one group (category). */
  listCustomerCodesInGroup(tenantId: string, group: string): Promise<string[]>;
  /** Customers matching code or name. activeOnly hides BLOCKED and PROSPECT ones. */
  searchCustomers(tenantId: string, options: SearchOptions & { activeOnly?: boolean }): Promise<MdCustomer[]>;
  /**
   * One page of customers for a list (28 Dec 2026): every word of `q` must be found in the code, name, TIN, phone, either
   * address or area; the walk-in customer is left out; A to Z by name. `counts` are per status, for the search without
   * the status filter. Each person sees what their data scope allows.
   */
  pageCustomers(
    tenantId: string,
    options: { q?: string; status?: MdCustomer['status']; skip: number; take: number },
  ): Promise<{ items: MdCustomerRow[]; total: number; counts: Record<MdCustomer['status'], number> }>;
  listPriceLists(tenantId: string): Promise<MdPriceList[]>;
  /** Prices of one price list valid on a date, for the given items or all. */
  listPrices(tenantId: string, filter: { priceListCode: string; itemCodes?: string[]; onDate: string }): Promise<MdPrice[]>;
  /** Items matching code, name or barcode. sellableOnly hides items that cannot be sold. */
  searchSellableItems(tenantId: string, options: SearchOptions & { itemGroup?: string; sellableOnly?: boolean }): Promise<MdItem[]>;
  /** A package by code, whatever its dates. */
  findPackage(tenantId: string, code: string): Promise<MdPackage | null>;
  /** Packages that can be sold on a date (YYYY-MM-DD), by code. */
  listRunningPackages(tenantId: string, onDate: string): Promise<MdPackage[]>;
  /** Gift events running on that date (7 Dec 2026), with their gifts and packages. */
  /** The fairs an order dated onDate can pick (7 Dec 2026): gift events from their first day to their valid date (else their last day). */
  listOpenFairs(tenantId: string, onDate: string): Promise<MdGiftEvent[]>;
  listRunningGiftEvents(tenantId: string, onDate: string): Promise<MdGiftEvent[]>;
}

/** A stock item the warehouse counts: short stock is only said of these. */
export const isCountedStock = (i: { type: string; hasTag?: boolean } | null | undefined): boolean => i?.type === 'STOCK' && i.hasTag !== false;
