import type { RouteComponent, RouteRecordRaw } from 'vue-router'

/**
 * Inventory (INVENTORY_MODULE=on): Core's item, unit, item-group, price, package and tax pages under /inventory, so the
 * Inventory sidebar and colours stay while they are used. Same screens, same rules and permissions as in Core.
 */
type Group = 'catalog' | 'pricing'

interface ScreenDef {
  code: string
  path: string
  name: string
  title: string
  group: Group
  item: string
  parent?: { title: string; to: string }
  component: () => Promise<RouteComponent | { default: RouteComponent }>
}

const doc = (title: string, to: string) => ({ title, to })

const SCREENS: ScreenDef[] = [
  { code: 'C02', path: 'items', name: 'inventory-items', title: 'Items', group: 'catalog', item: 'items', component: () => import('../core/views/ItemListView.vue') },
  { code: 'C03', path: 'items/:id', name: 'inventory-item', title: 'Item', group: 'catalog', item: 'items', parent: doc('Items', '/inventory/items'), component: () => import('../core/views/ItemFormView.vue') },
  { code: 'C12', path: 'item-groups', name: 'inventory-item-groups', title: 'Item Groups', group: 'catalog', item: 'item-groups', component: () => import('../core/views/ReferenceView.vue') },
  { code: 'C11', path: 'uoms', name: 'inventory-uoms', title: 'Units of Measure', group: 'catalog', item: 'uoms', component: () => import('../core/views/UomsView.vue') },
  { code: 'C08', path: 'price-lists', name: 'inventory-price-lists', title: 'Price Lists', group: 'pricing', item: 'price-lists', component: () => import('../core/views/PriceListsView.vue') },
  { code: 'C09', path: 'price-lists/:id', name: 'inventory-price-list', title: 'Price list', group: 'pricing', item: 'price-lists', parent: doc('Price Lists', '/inventory/price-lists'), component: () => import('../core/views/PriceListFormView.vue') },
  { code: 'C15', path: 'packages', name: 'inventory-packages', title: 'Packages', group: 'pricing', item: 'packages', component: () => import('../core/views/PackagesView.vue') },
  { code: 'C16', path: 'packages/:id', name: 'inventory-package', title: 'Package', group: 'pricing', item: 'packages', parent: doc('Packages', '/inventory/packages'), component: () => import('../core/views/PackageFormView.vue') },
  { code: 'C10', path: 'tax-codes', name: 'inventory-tax-codes', title: 'Tax Codes', group: 'pricing', item: 'tax-codes', component: () => import('../core/views/TaxCodesView.vue') },
]

export const inventoryRoutes: RouteRecordRaw[] = [
  // No home page of its own yet: the tile opens the items.
  { path: '/inventory', name: 'inventory-home', redirect: '/inventory/items' },
  ...SCREENS.map(
    (s): RouteRecordRaw => ({
      path: `/inventory/${s.path}`,
      name: s.name,
      component: s.component,
      meta: { code: s.code, title: s.title, module: 'inventory', layout: 'module', menuGroup: s.group, menuItem: s.item, parent: s.parent },
    }),
  ),
]
