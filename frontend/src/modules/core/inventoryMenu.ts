import { computed, reactive } from 'vue'
import { ArrowLeftRight, Boxes, ClipboardCheck, ClipboardList, Gift, PartyPopper, Layers, Package, PackageCheck, Percent, Ruler, SlidersHorizontal, Tags, Warehouse } from '@lucide/vue'
import { api } from '@/api/http'
import type { ModuleTile } from '@/api/session'
import type { MenuGroup } from '../common/menu'
import { CORE_MENU } from './menu'

/**
 * Core's menu as a client drew it (30 Nov 2026, CORE_INVENTORY_MENU=on): Items & Units and Prices & Tax combined as
 * Inventory, with Item Groups; then Stock (the WMS's screens, where one is connected) and Purchasing (Purchase's orders and
 * goods receipts, which open in Purchase). Customers & Suppliers, Warehouses and Setup stay as they are. Same pages,
 * rules and permissions either way.
 */
const state = reactive({ inventory: false, wmsOpen: false })
let asked: Promise<void> | null = null

/** Asked once per page load, from the launcher's answer. Until then (or before sign-in) the standard Core menu shows. */
export function loadCoreMenu(): Promise<void> {
  asked ??= api<{ coreMenu?: string; items: ModuleTile[] }>('/me/modules', { silent: true })
    .then((m) => {
      state.inventory = m.coreMenu === 'inventory'
      state.wmsOpen = m.items.some((t) => t.code === 'wms' && t.state === 'OPEN')
    })
    .catch(() => {
      asked = null // ask again once signed in
    })
  return asked ?? Promise.resolve()
}

export const coreInventoryMenu = (): boolean => state.inventory

const INVENTORY: MenuGroup = {
  key: 'catalog',
  title: 'Inventory',
  icon: Package,
  to: '/core/items',
  items: [
    { key: 'items', label: 'Items', to: '/core/items', icon: Package },
    { key: 'item-groups', label: 'Item Groups', to: '/core/item-groups', icon: Layers },
    { key: 'uoms', label: 'Units of Measure', to: '/core/uoms', icon: Ruler },
    { key: 'price-lists', label: 'Price Lists', to: '/core/price-lists', icon: Tags },
    { key: 'packages', label: 'Packages', to: '/core/packages', icon: Gift },
    { key: 'gift-events', label: 'Gift Events', to: '/core/gift-events', icon: PartyPopper },
    { key: 'tax-codes', label: 'Tax Codes', to: '/core/tax-codes', icon: Percent },
  ],
}

/** I2 (CoreStock*.html): the WMS's stock, read only, as a client named the pages. */
const STOCK: MenuGroup = {
  key: 'stock',
  title: 'Stock',
  icon: Warehouse,
  to: '/core/stock/branches',
  items: [
    { key: 'stock-branches', label: 'All Branches Stock', to: '/core/stock/branches', icon: Boxes },
    { key: 'stock-transactions', label: 'Stock Transactions', to: '/core/stock/transactions', icon: ArrowLeftRight },
    { key: 'stock-takes', label: 'Stock Take Sheets', to: '/core/stock/takes', icon: ClipboardCheck },
    { key: 'stock-adjustments', label: 'Stock Adjustments', to: '/core/stock/adjustments', icon: SlidersHorizontal },
  ],
}

const PURCHASING: MenuGroup = {
  key: 'purchasing',
  title: 'Purchasing',
  icon: ClipboardCheck,
  to: '/purchase/orders',
  items: [
    { key: 'purchase-orders', label: 'Purchase Order', to: '/purchase/orders', icon: ClipboardList },
    { key: 'goods-receipts', label: 'Goods Receipt', to: '/purchase/receipts', icon: PackageCheck },
  ],
}

const menu = computed<MenuGroup[]>(() => {
  if (!state.inventory) return CORE_MENU
  const rest = CORE_MENU.filter((g) => g.key !== 'catalog' && g.key !== 'pricing')
  return [INVENTORY, ...(state.wmsOpen ? [STOCK] : []), PURCHASING, ...rest]
})

export function coreMenu(): MenuGroup[] {
  void loadCoreMenu()
  return menu.value
}
