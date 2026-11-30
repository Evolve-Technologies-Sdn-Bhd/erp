import { computed } from 'vue'
import { Boxes, ClipboardCheck, ClipboardList, Gift, Layers, MapPin, Package, PackageCheck, Percent, Ruler, Tags, Warehouse } from '@lucide/vue'
import type { MenuGroup } from '../common/menu'
import { inventoryWmsOpen, loadInventory } from './state'

/**
 * Inventory sidebar, as a client drew it (30 Nov 2026): items and units, prices and tax, stock, purchasing. Every page
 * is an existing one: Core's (served under /inventory so this sidebar stays), the WMS's stock screens where a WMS is
 * connected, and Purchase's orders and goods receipts (they open in Purchase).
 */
const CATALOG: MenuGroup = {
  key: 'catalog',
  title: 'Items & Units',
  icon: Package,
  to: '/inventory/items',
  items: [
    { key: 'items', label: 'Items', to: '/inventory/items', icon: Package },
    { key: 'item-groups', label: 'Item Groups', to: '/inventory/item-groups', icon: Layers },
    { key: 'uoms', label: 'Units of Measure', to: '/inventory/uoms', icon: Ruler },
  ],
}

const PRICING: MenuGroup = {
  key: 'pricing',
  title: 'Prices & Tax',
  icon: Tags,
  to: '/inventory/price-lists',
  items: [
    { key: 'price-lists', label: 'Price Lists', to: '/inventory/price-lists', icon: Tags },
    { key: 'packages', label: 'Packages', to: '/inventory/packages', icon: Gift },
    { key: 'tax-codes', label: 'Tax Codes', to: '/inventory/tax-codes', icon: Percent },
  ],
}

/** The WMS's own screens, read only. Stock transactions, stock takes and adjustments come in step I2. */
const STOCK: MenuGroup = {
  key: 'stock',
  title: 'Stock',
  icon: Warehouse,
  to: '/wms/inventory',
  items: [
    { key: 'wms-inventory', label: 'Stock on Hand', to: '/wms/inventory', icon: Boxes },
    { key: 'wms-stock-location', label: 'Stock Location', to: '/wms/stock-location', icon: MapPin },
  ],
}

const PURCHASING: MenuGroup = {
  key: 'purchasing',
  title: 'Purchasing',
  icon: ClipboardCheck,
  to: '/purchase/orders',
  items: [
    { key: 'purchase-orders', label: 'Purchase Order', to: '/purchase/orders', icon: ClipboardList },
    { key: 'purchase-receipts', label: 'Goods Receipt', to: '/purchase/receipts', icon: PackageCheck },
  ],
}

const menu = computed<MenuGroup[]>(() => [CATALOG, PRICING, ...(inventoryWmsOpen() ? [STOCK] : []), PURCHASING])

export function inventoryMenu(): MenuGroup[] {
  void loadInventory()
  return menu.value
}
