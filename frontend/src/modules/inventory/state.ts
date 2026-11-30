import { reactive } from 'vue'
import { api } from '@/api/http'
import type { ModuleTile } from '@/api/session'

/**
 * Whether this company uses the Inventory tile (INVENTORY_MODULE=on) and has a WMS connected, read from the launcher's
 * tiles once per page load. Until the answer arrives (or when it cannot be read, before sign-in) Inventory is off, which
 * is what every company has unless it turned it on.
 */
const state = reactive({ on: false, wmsOpen: false })
let asked: Promise<void> | null = null

export function loadInventory(): Promise<void> {
  asked ??= api<{ items: ModuleTile[] }>('/me/modules', { silent: true })
    .then(({ items }) => {
      state.on = items.some((t) => t.code === 'inventory')
      state.wmsOpen = items.some((t) => t.code === 'wms' && t.state === 'OPEN')
    })
    .catch(() => {
      asked = null // ask again once signed in
    })
  return asked ?? Promise.resolve()
}

export const inventoryOn = (): boolean => state.on
export const inventoryWmsOpen = (): boolean => state.wmsOpen

/** Core pages that live under Inventory while it is on: /core/items/… opens as /inventory/items/…. */
const MOVED = /^\/core\/(items|uoms|price-lists|packages|tax-codes)(\/|$)/

export function inventoryPath(path: string): string | null {
  return MOVED.test(path) ? path.replace(/^\/core\//, '/inventory/') : null
}
