import { api } from '@/api/http'
import type { ListQuery, ListResponse } from '@/api/list'
import type { CoreDashboard, CustomerDetail, CustomerLookalike, CustomerTransfer, CustomerFormOptions, CustomerInput, CustomerListItem, ItemDetail, ItemFormOptions, ItemGroupDefaults, ItemInput, ImportAnswer, ImportKind, ImportKindInfo, ItemListItem, PriceListDetail, PriceListInput, PriceListListItem, PurchasableItemOption, ReferenceData, ReferenceListKey, SellableItemOption, TaxCodeDetail, TaxCodesData, TaxType, WarehouseDetail, WarehousesData, SupplierDetail, SupplierFormOptions, SupplierInput, SupplierListItem, SupplierOption, UomDetail, UomsData, PackageCarryOver, PackageDetail, PackageInput, PackageListItem, GiftEventDetail, GiftEventInput, GiftEventListItem, CustomerSettings, CustomerSettingsView, PostcodesData, PostcodeImportAnswer, PostcodeLookup } from '../types'

/** Core API (/api/v1/core). Each build step adds its resources here. */
export const coreApi = {
  dashboard: () => api<CoreDashboard>('/core/dashboard'),
}

export const coreLookupsApi = {
  itemForm: () => api<ItemFormOptions>('/core/lookups/item-form'),
  suppliers: (q: string) => api<{ items: SupplierOption[] }>('/core/lookups/suppliers', { query: { q } }),
  customerForm: () => api<CustomerFormOptions>('/core/lookups/customer-form'),
  supplierForm: () => api<SupplierFormOptions>('/core/lookups/supplier-form'),
  purchasableItems: (q: string) => api<{ items: PurchasableItemOption[] }>('/core/lookups/purchasable-items', { query: { q } }),
  sellableItems: (q: string) => api<{ items: SellableItemOption[] }>('/core/lookups/sellable-items', { query: { q } }),
  activeItems: (q: string) => api<{ items: SellableItemOption[] }>('/core/lookups/active-items', { query: { q } }),
}

export const coreItemsApi = {
  list: (query: ListQuery) => api<ListResponse<ItemListItem>>('/core/items', { query }),
  get: (id: string) => api<ItemDetail>(`/core/items/${id}`),
  create: (input: ItemInput & { code: string }) => api<ItemDetail>('/core/items', { method: 'POST', body: input }),
  update: (id: string, input: ItemInput & { version: number }) => api<ItemDetail>(`/core/items/${id}`, { method: 'PATCH', body: input }),
  setStatus: (id: string, action: 'block' | 'activate' | 'discontinue', version: number) => api<ItemDetail>(`/core/items/${id}/${action}`, { method: 'POST', body: { version } }),
  remove: (id: string, version: number) => api<{ deleted: boolean; code: string }>(`/core/items/${id}`, { method: 'DELETE', query: { version } }),
}

export const coreUomsApi = {
  list: () => api<UomsData>('/core/uoms'),
  get: (id: string) => api<UomDetail>(`/core/uoms/${id}`),
  create: (input: { code: string; name: string; decimals: number }) => api<UomsData>('/core/uoms', { method: 'POST', body: input }),
  update: (id: string, input: { name: string; decimals: number; isActive: boolean; version: number }) => api<UomsData>(`/core/uoms/${id}`, { method: 'PATCH', body: input }),
  remove: (id: string, version: number) => api<UomsData>(`/core/uoms/${id}`, { method: 'DELETE', query: { version } }),
}

/** Phase 5 · salespeople asking to take over another salesperson's customer. */
export const coreTransfersApi = {
  list: (status: string) => api<{ items: CustomerTransfer[]; statusCounts: Record<string, number> }>('/core/customer-transfers', { query: { status } }),
  approve: (id: string, version: number, note: string | null) => api<CustomerTransfer>(`/core/customer-transfers/${id}/approve`, { method: 'POST', body: { version, note } }),
  reject: (id: string, version: number, note: string) => api<CustomerTransfer>(`/core/customer-transfers/${id}/reject`, { method: 'POST', body: { version, note } }),
}

export const coreSettingsApi = {
  customers: () => api<CustomerSettingsView>('/core/settings/customers'),
  saveCustomers: (input: CustomerSettings & { version: number }) => api<CustomerSettingsView>('/core/settings/customers', { method: 'PUT', body: input }),
}

export const coreCustomersApi = {
  list: (query: ListQuery) => api<ListResponse<CustomerListItem>>('/core/customers', { query }),
  get: (id: string) => api<CustomerDetail>(`/core/customers/${id}`),
  create: (input: CustomerInput & { status: 'ACTIVE' | 'PROSPECT'; cameFromEnquiry: string | null; notDuplicate?: boolean }) => api<CustomerDetail>('/core/customers', { method: 'POST', body: input }),
  /** Phase 5: customers that look like this one (phone, name, address), in every branch. */
  check: (input: { name: string; phone: string | null; address: string | null }) => api<{ items: CustomerLookalike[] }>('/core/customers/check', { method: 'POST', body: input }),
  update: (id: string, input: CustomerInput & { version: number }) => api<CustomerDetail>(`/core/customers/${id}`, { method: 'PATCH', body: input }),
  setStatus: (id: string, action: 'block' | 'activate', version: number) => api<CustomerDetail>(`/core/customers/${id}/${action}`, { method: 'POST', body: { version } }),
  /** The office has checked a customer a salesperson added from an order (phase 5). */
  complete: (id: string, version: number) => api<CustomerDetail>(`/core/customers/${id}/complete`, { method: 'POST', body: { version } }),
  remove: (id: string, version: number) => api<{ deleted: boolean; code: string }>(`/core/customers/${id}`, { method: 'DELETE', query: { version } }),
}

export const coreSuppliersApi = {
  list: (query: ListQuery) => api<ListResponse<SupplierListItem>>('/core/suppliers', { query }),
  supplies: () => api<{ items: string[] }>('/core/suppliers/supplies'),
  get: (id: string) => api<SupplierDetail>(`/core/suppliers/${id}`),
  create: (input: SupplierInput) => api<SupplierDetail>('/core/suppliers', { method: 'POST', body: input }),
  update: (id: string, input: SupplierInput & { version: number }) => api<SupplierDetail>(`/core/suppliers/${id}`, { method: 'PATCH', body: input }),
  setStatus: (id: string, action: 'block' | 'activate', version: number) => api<SupplierDetail>(`/core/suppliers/${id}/${action}`, { method: 'POST', body: { version } }),
  remove: (id: string, version: number) => api<{ deleted: boolean; code: string }>(`/core/suppliers/${id}`, { method: 'DELETE', query: { version } }),
}

export const corePriceListsApi = {
  list: (query: ListQuery) => api<ListResponse<PriceListListItem>>('/core/price-lists', { query }),
  get: (id: string) => api<PriceListDetail>(`/core/price-lists/${id}`),
  create: (input: PriceListInput & { code: string; isActive: boolean }) => api<PriceListDetail>('/core/price-lists', { method: 'POST', body: input }),
  update: (id: string, input: PriceListInput & { version: number }) => api<PriceListDetail>(`/core/price-lists/${id}`, { method: 'PATCH', body: input }),
  setStatus: (id: string, action: 'deactivate' | 'activate', version: number) => api<PriceListDetail>(`/core/price-lists/${id}/${action}`, { method: 'POST', body: { version } }),
  remove: (id: string, version: number) => api<{ deleted: boolean; code: string }>(`/core/price-lists/${id}`, { method: 'DELETE', query: { version } }),
}

export const coreGiftEventsApi = {
  list: (query: ListQuery) => api<ListResponse<GiftEventListItem>>('/core/gift-events', { query }),
  get: (id: string) => api<GiftEventDetail>(`/core/gift-events/${id}`),
  create: (input: GiftEventInput & { code: string }) => api<GiftEventDetail>('/core/gift-events', { method: 'POST', body: input }),
  update: (id: string, input: GiftEventInput & { version: number }) => api<GiftEventDetail>(`/core/gift-events/${id}`, { method: 'PATCH', body: input }),
  end: (id: string, version: number) => api<GiftEventDetail>(`/core/gift-events/${id}/end`, { method: 'POST', body: { version } }),
  remove: (id: string, version: number) => api<{ deleted: boolean; code: string }>(`/core/gift-events/${id}`, { method: 'DELETE', query: { version } }),
}

export const corePackagesApi = {
  list: (query: ListQuery) => api<ListResponse<PackageListItem> & { categories: string[] }>('/core/packages', { query }),
  get: (id: string) => api<PackageDetail>(`/core/packages/${id}`),
  create: (input: PackageInput & { code: string; copiedFrom?: string }) => api<PackageDetail>('/core/packages', { method: 'POST', body: input }),
  /** Duplicate (28 Dec 2026): the code a new form starts with (the picture is copied when the copy is saved). */
  duplicate: (id: string) => api<{ code: string }>(`/core/packages/${id}/duplicate`, { method: 'POST' }),
  carryOverChoices: (id: string, from: string) => api<PackageCarryOver>(`/core/packages/${id}/carry-over`, { query: { from } }),
  carryOver: (id: string, body: { from: string; giftEvents: string[]; vouchers: string[] }) => api<{ giftEvents: string[]; vouchers: string[] }>(`/core/packages/${id}/carry-over`, { method: 'POST', body }),
  update: (id: string, input: PackageInput & { version: number }) => api<PackageDetail>(`/core/packages/${id}`, { method: 'PATCH', body: input }),
  end: (id: string, version: number) => api<PackageDetail>(`/core/packages/${id}/end`, { method: 'POST', body: { version } }),
  remove: (id: string, version: number) => api<{ deleted: boolean; code: string }>(`/core/packages/${id}`, { method: 'DELETE', query: { version } }),
}

export const coreTaxCodesApi = {
  list: () => api<TaxCodesData>('/core/tax-codes'),
  get: (code: string) => api<TaxCodeDetail>(`/core/tax-codes/${code}`),
  create: (input: { code: string; name: string; type: TaxType; rate: string; validFrom: string }) => api<TaxCodeDetail>('/core/tax-codes', { method: 'POST', body: input }),
  update: (code: string, input: { name: string; type: TaxType; isActive: boolean; version: number }) => api<TaxCodeDetail>(`/core/tax-codes/${code}`, { method: 'PATCH', body: input }),
  addRate: (code: string, input: { rate: string; validFrom: string; name: string; version: number }) => api<TaxCodeDetail>(`/core/tax-codes/${code}/rates`, { method: 'POST', body: input }),
  removeRate: (code: string, id: string, version: number) => api<TaxCodeDetail>(`/core/tax-codes/${code}/rates/${id}`, { method: 'DELETE', query: { version } }),
  remove: (code: string, version: number) => api<{ deleted: boolean; code: string }>(`/core/tax-codes/${code}`, { method: 'DELETE', query: { version } }),
}

export const coreReferenceApi = {
  list: () => api<ReferenceData>('/core/reference'),
  create: (list: ReferenceListKey, input: { name: string; days?: number; code?: string | null; description?: string | null; kind?: string; sortOrder?: number } & Partial<ItemGroupDefaults>) => api<ReferenceData>(`/core/reference/${list}`, { method: 'POST', body: input }),
  update: (list: ReferenceListKey, id: string, input: { name: string; days?: number; code?: string | null; description?: string | null; kind?: string; sortOrder?: number; isActive: boolean; version: number } & Partial<ItemGroupDefaults>) =>
    api<ReferenceData>(`/core/reference/${list}/${id}`, { method: 'PATCH', body: input }),
  remove: (list: ReferenceListKey, id: string, version: number) => api<ReferenceData>(`/core/reference/${list}/${id}`, { method: 'DELETE', query: { version } }),
}

export const coreWarehousesApi = {
  list: () => api<WarehousesData>('/core/warehouses'),
  get: (id: string) => api<WarehouseDetail>(`/core/warehouses/${id}`),
  create: (input: { code: string; name: string; branchCode: string }) => api<WarehousesData>('/core/warehouses', { method: 'POST', body: input }),
  update: (id: string, input: { name: string; branchCode: string; isActive: boolean; version: number }) => api<WarehousesData>(`/core/warehouses/${id}`, { method: 'PATCH', body: input }),
  remove: (id: string, version: number) => api<WarehousesData>(`/core/warehouses/${id}`, { method: 'DELETE', query: { version } }),
}

/** C14: Check saves nothing; Load saves the rows that pass. The file goes up again with each, so nothing waits on the server. */
function importForm(kind: ImportKind, file: File, keepCodes: boolean): FormData {
  const form = new FormData()
  form.append('kind', kind)
  form.append('keepCodes', String(keepCodes))
  form.append('file', file)
  return form
}

/** C26 · Postcodes (7 Dec 2026). */
export const corePostcodesApi = {
  list: (query: { q?: string; area?: string; page?: number; pageSize?: number }) => api<PostcodesData>('/core/postcodes', { query }),
  lookup: (postcode: string) => api<PostcodeLookup>(`/core/postcodes/lookup/${encodeURIComponent(postcode)}`, { silent: true }),
  importFile: (file: File, step: 'check' | 'load') => {
    const form = new FormData()
    form.append('step', step)
    form.append('file', file)
    return api<PostcodeImportAnswer>('/core/postcodes/import', { method: 'POST', body: form })
  },
  create: (row: { postcode: string; location: string; state: string; areaName: string }) => api<{ saved: boolean }>('/core/postcodes', { method: 'POST', body: row }),
  update: (id: string, row: { postcode: string; location: string; state: string; areaName: string }) => api<{ saved: boolean }>(`/core/postcodes/${id}`, { method: 'PATCH', body: row }),
  remove: (id: string) => api<{ deleted: boolean }>(`/core/postcodes/${id}`, { method: 'DELETE' }),
}

export const coreImportsApi = {
  kinds: () => api<{ kinds: ImportKindInfo[] }>('/core/imports/kinds'),
  check: (kind: ImportKind, file: File, keepCodes = false) => api<ImportAnswer>('/core/imports/check', { method: 'POST', body: importForm(kind, file, keepCodes) }),
  load: (kind: ImportKind, file: File, keepCodes = false) => api<ImportAnswer>('/core/imports/load', { method: 'POST', body: importForm(kind, file, keepCodes) }),
}
