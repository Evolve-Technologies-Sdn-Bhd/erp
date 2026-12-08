import type { RouteRecordRaw } from 'vue-router'

const Placeholder = () => import('./views/PlaceholderView.vue')
const ItemList = () => import('./views/ItemListView.vue')
const ItemForm = () => import('./views/ItemFormView.vue')
const Uoms = () => import('./views/UomsView.vue')
const CustomerList = () => import('./views/CustomerListView.vue')
const CustomerForm = () => import('./views/CustomerFormView.vue')
const SupplierList = () => import('./views/SupplierListView.vue')
const SupplierForm = () => import('./views/SupplierFormView.vue')
const PriceLists = () => import('./views/PriceListsView.vue')
const PriceListForm = () => import('./views/PriceListFormView.vue')
const TaxCodes = () => import('./views/TaxCodesView.vue')
const Reference = () => import('./views/ReferenceView.vue')
const Warehouses = () => import('./views/WarehousesView.vue')
const Import = () => import('./views/ImportView.vue')

type Group = 'catalog' | 'parties' | 'pricing' | 'warehouses' | 'setup' | 'stock'

interface ScreenDef {
  code: string
  path: string
  name: string
  title: string
  group: Group
  item: string
  /** Core build step (C2–C7) that delivers the screen */
  step: number
  /** Approved design in docs/design/mockups */
  mockup: string
  /** The permission that opens the page, where it is not core.view (the Stock pages read the WMS: wms.view). */
  permission?: string
  /** A full page without the sidebar (a print preview). */
  bare?: boolean
  parent?: { title: string; to: string }
  component?: RouteRecordRaw['component']
}

const doc = (title: string, to: string) => ({ title, to })

/** Every Core screen (CLAUDE.md → Phase 3 · Screens). Screens not built yet show a placeholder naming their step. */
const SCREENS: ScreenDef[] = [
  { code: 'C02', path: 'items', name: 'core-items', title: 'Items', group: 'catalog', item: 'items', step: 2, mockup: 'CoreItemList.html', component: ItemList },
  { code: 'C03', path: 'items/:id', name: 'core-item', title: 'Item', group: 'catalog', item: 'items', step: 2, mockup: 'CoreItemForm.html', parent: doc('Items', '/core/items'), component: ItemForm },
  { code: 'C11', path: 'uoms', name: 'core-uoms', title: 'Units of Measure', group: 'catalog', item: 'uoms', step: 2, mockup: 'CoreUoms.html', component: Uoms },
  { code: 'C04', path: 'customers', name: 'core-customers', title: 'Customers', group: 'parties', item: 'customers', step: 3, mockup: 'CoreCustomerList.html', component: CustomerList },
  { code: 'C05', path: 'customers/:id', name: 'core-customer', title: 'Customer', group: 'parties', item: 'customers', step: 3, mockup: 'CoreCustomerForm.html', parent: doc('Customers', '/core/customers'), component: CustomerForm },
  { code: 'C17', path: 'customer-transfers', name: 'core-customer-transfers', title: 'Customer Transfers', group: 'parties', item: 'customer-transfers', step: 3, mockup: '', component: () => import('./views/CustomerTransfersView.vue') },
  { code: 'C06', path: 'suppliers', name: 'core-suppliers', title: 'Suppliers', group: 'parties', item: 'suppliers', step: 4, mockup: 'CoreSupplierList.html', component: SupplierList },
  { code: 'C07', path: 'suppliers/:id', name: 'core-supplier', title: 'Supplier', group: 'parties', item: 'suppliers', step: 4, mockup: 'CoreSupplierForm.html', parent: doc('Suppliers', '/core/suppliers'), component: SupplierForm },
  { code: 'C15', path: 'packages', name: 'core-packages', title: 'Packages', group: 'pricing', item: 'packages', step: 5, mockup: 'CorePackages.html', component: () => import('./views/PackagesView.vue') },
  { code: 'C24', path: 'gift-events', name: 'core-gift-events', title: 'Gift Events', group: 'pricing', item: 'gift-events', step: 5, mockup: '', component: () => import('./views/GiftEventsView.vue') },
  { code: 'C25', path: 'gift-events/:id', name: 'core-gift-event', title: 'Gift Event', group: 'pricing', item: 'gift-events', step: 5, mockup: '', parent: doc('Gift Events', '/core/gift-events'), component: () => import('./views/GiftEventFormView.vue') },
  { code: 'C16', path: 'packages/:id', name: 'core-package', title: 'Package', group: 'pricing', item: 'packages', step: 5, mockup: 'CorePackageForm.html', parent: doc('Packages', '/core/packages'), component: () => import('./views/PackageFormView.vue') },
  { code: 'C08', path: 'price-lists', name: 'core-price-lists', title: 'Price Lists', group: 'pricing', item: 'price-lists', step: 5, mockup: 'CorePriceLists.html', component: PriceLists },
  { code: 'C09', path: 'price-lists/:id', name: 'core-price-list', title: 'Price list', group: 'pricing', item: 'price-lists', step: 5, mockup: 'CorePriceListForm.html', parent: doc('Price Lists', '/core/price-lists'), component: PriceListForm },
  { code: 'C10', path: 'tax-codes', name: 'core-tax-codes', title: 'Tax Codes', group: 'pricing', item: 'tax-codes', step: 6, mockup: 'CoreTaxCodes.html', component: TaxCodes },
  // Core's Inventory menu (CORE_INVENTORY_MENU=on): C12 with the lists items and packages pick from.
  { code: 'C12', path: 'item-groups', name: 'core-item-groups', title: 'Item Groups', group: 'catalog', item: 'item-groups', step: 6, mockup: 'CoreReference.html', component: Reference },
  { code: 'C12', path: 'reference', name: 'core-reference', title: 'Reference Lists', group: 'setup', item: 'reference', step: 6, mockup: 'CoreReference.html', component: Reference },
  // Postcodes (7 Dec 2026): a postcode's state and area, loaded from the company's workbook.
  { code: 'C26', path: 'postcodes', name: 'core-postcodes', title: 'Postcodes', group: 'setup', item: 'postcodes', step: 6, mockup: '', component: () => import('./views/PostcodesView.vue') },
  { code: 'C13', path: 'warehouses', name: 'core-warehouses', title: 'Warehouses', group: 'warehouses', item: 'warehouses', step: 6, mockup: 'CoreWarehouses.html', component: Warehouses },
  // Customer Settings (30 Nov 2026, a client's customer slides): capitals, +60 phones, simple credit, customers by area.
  { code: 'C18', path: 'customer-settings', name: 'core-customer-settings', title: 'Customer Settings', group: 'setup', item: 'customer-settings', step: 3, mockup: '', component: () => import('./views/CustomerSettingsView.vue') },
  // I2 · Core › Inventory › Stock (CoreStock*.html, 30 Nov 2026): the WMS's stock, read only.
  { code: 'C19', path: 'stock/branches', name: 'core-stock-branches', title: 'All Branches Stock', group: 'stock', item: 'stock-branches', step: 6, mockup: 'CoreStockByBranch.html', permission: 'wms.view', component: () => import('./views/StockByBranchView.vue') },
  { code: 'C20', path: 'stock/transactions', name: 'core-stock-transactions', title: 'Stock Transactions', group: 'stock', item: 'stock-transactions', step: 6, mockup: 'CoreStockTransactions.html', permission: 'wms.view', component: () => import('./views/StockTransactionsView.vue') },
  { code: 'C21', path: 'stock/takes', name: 'core-stock-takes', title: 'Stock Take Sheets', group: 'stock', item: 'stock-takes', step: 6, mockup: 'CoreStockTakes.html', permission: 'wms.view', component: () => import('./views/StockTakesView.vue') },
  { code: 'C22', path: 'stock/takes/:id', name: 'core-stock-take', title: 'Stock take', group: 'stock', item: 'stock-takes', step: 6, mockup: 'CoreStockTakeSheet.html', permission: 'wms.view', parent: doc('Stock Take Sheets', '/core/stock/takes'), component: () => import('./views/StockTakeSheetView.vue') },
  { code: 'C22', path: 'stock/takes/:id/print', name: 'core-stock-take-print', title: 'Print preview', group: 'stock', item: 'stock-takes', step: 6, mockup: 'CoreStockTakeSheet.html', permission: 'wms.view', bare: true, component: () => import('./views/StockTakePrintView.vue') },
  { code: 'C23', path: 'stock/adjustments', name: 'core-stock-adjustments', title: 'Stock Adjustments', group: 'stock', item: 'stock-adjustments', step: 6, mockup: 'CoreStockAdjustments.html', permission: 'wms.view', component: () => import('./views/StockAdjustmentsView.vue') },
  { code: 'C14', path: 'import', name: 'core-import', title: 'Import', group: 'setup', item: 'import', step: 7, mockup: 'CoreImport.html', component: Import },
]

export const coreRoutes: RouteRecordRaw[] = [
  {
    path: '/core',
    name: 'core-home',
    component: () => import('./views/CoreHomeView.vue'),
    meta: { code: 'C01', title: 'Core home', module: 'core', layout: 'module-home', mockup: 'CoreHome.html' },
  },
  ...SCREENS.map(
    (s): RouteRecordRaw => ({
      path: `/core/${s.path}`,
      name: s.name,
      component: s.component ?? Placeholder,
      meta: {
        code: s.code,
        title: s.title,
        module: 'core',
        layout: s.bare ? 'bare' : 'module',
        ...(s.permission && { permission: s.permission }),
        menuGroup: s.group,
        menuItem: s.item,
        parent: s.parent,
        step: s.step,
        mockup: s.mockup,
      },
    }),
  ),
]
