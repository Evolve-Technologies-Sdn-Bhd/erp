import type { Component } from 'vue'

/** Sidebar types shared by every module's menu (and the shared layouts). */
export interface MenuItem {
  key: string
  label: string
  to: string
  icon: Component
}

export type MenuGroupKey =
  | 'wms'
  | 'planning'
  | 'transaction'
  | 'billing'
  | 'promotions'
  | 'policies'
  | 'reports'
  | 'catalog'
  | 'parties'
  | 'pricing'
  | 'warehouses'
  | 'stock'
  | 'purchasing'
  | 'setup'
  | 'organisation'
  | 'access'
  | 'security'
  | 'account'

export interface MenuGroup {
  key: MenuGroupKey
  title: string
  icon: Component
  /** Where the home tile for this group goes */
  to: string
  items: MenuItem[]
}

/**
 * The group a page belongs to: the one its route names, else the one listing its page (a company that groups the menu
 * its own way, such as Core's Inventory menu), else the first.
 */
export function groupOf(menu: MenuGroup[], menuGroup: string | undefined, menuItem: string | undefined): MenuGroup | undefined {
  return menu.find((g) => g.key === menuGroup) ?? (menuItem ? menu.find((g) => g.items.some((i) => i.key === menuItem)) : undefined) ?? menu[0]
}
