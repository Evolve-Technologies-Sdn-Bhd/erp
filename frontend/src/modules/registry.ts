import type { MenuGroup } from './common/menu'
import { CONFIG_MENU } from './configuration/menu'
import { coreMenu } from './core/inventoryMenu'
import { purchaseApi } from './purchase/api/purchase'
import { PURCHASE_MENU } from './purchase/menu'
import { salesApi } from './sales/api/sales'
import { loadSalesFlow, salesMenu } from './sales/flow'
import { SERVICE_MENU } from './service/menu'
import { WMS_MENU } from './wms/menu'

export type ModuleKey = 'purchase' | 'sales' | 'core' | 'config' | 'wms' | 'service'

/** What the shared layouts need to know about a module. */
export interface ModuleDef {
  key: ModuleKey
  label: string
  home: string
  menu: MenuGroup[]
  /** Left out by modules without approvals (Core, Configuration): the top bar then shows no Approvals link. */
  approvalsTo?: string
  approvalsCount?: () => Promise<{ waitingForMe: number }>
}

export const MODULES: Record<ModuleKey, ModuleDef> = {
  purchase: {
    key: 'purchase',
    label: 'Purchase',
    home: '/purchase',
    menu: PURCHASE_MENU,
    approvalsTo: '/purchase/approvals',
    approvalsCount: purchaseApi.approvalsCount,
  },
  sales: {
    key: 'sales',
    label: 'Sales',
    home: '/sales',
    // Read through a getter: the menu follows the company's Sales flow (S34), asked for on first use.
    get menu() {
      loadSalesFlow()
      return salesMenu()
    },
    approvalsTo: '/sales/approvals',
    approvalsCount: salesApi.approvalsCount,
  },
  core: {
    key: 'core',
    label: 'Core',
    home: '/core',
    // The standard menu, or a client's Inventory grouping (CORE_INVENTORY_MENU=on).
    get menu() {
      return coreMenu()
    },
  },
  config: {
    key: 'config',
    label: 'Configuration',
    home: '/config',
    menu: CONFIG_MENU,
  },
  wms: {
    key: 'wms',
    label: 'WMS',
    home: '/wms',
    menu: WMS_MENU,
  },
  service: {
    key: 'service',
    label: 'Scheduling',
    home: '/service',
    menu: SERVICE_MENU,
  },
}

/** The module a route belongs to. Purchase is the fallback for routes outside a module. */
export function moduleDef(key: string | undefined): ModuleDef {
  return key && key in MODULES ? MODULES[key as keyof typeof MODULES] : MODULES.purchase
}
