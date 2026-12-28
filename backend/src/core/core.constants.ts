/** Entity type codes used in sys_activity for Core records (the record's id is the entity id). */
export const CORE_ENTITY = {
  ITEM: 'MDM_ITEM',
  UOM: 'MDM_UOM',
  CUSTOMER: 'MDM_CUSTOMER',
  SUPPLIER: 'MDM_SUPPLIER',
  PRICE_LIST: 'MDM_PRICE_LIST',
  PACKAGE: 'MDM_PACKAGE',
  GIFT_EVENT: 'MDM_GIFT_EVENT',
  TAX_CODE: 'MDM_TAX_CODE',
  WAREHOUSE: 'MDM_WAREHOUSE',
  /** Postcodes (7 Dec 2026): one activity line per change or load, on the company. */
  POSTCODES: 'MDM_POSTCODES',
  /** An item group, customer category, area or credit term (C12). */
  REFERENCE: 'MDM_REFERENCE',
} as const;

export type CoreEntityType = (typeof CORE_ENTITY)[keyof typeof CORE_ENTITY];

/** Numbering keys in sys_number_sequence (module "core"). Other Core codes are typed by the user. */
export const CORE_DOC_TYPE = {
  CUSTOMER: 'CUSTOMER',
  SUPPLIER: 'SUPPLIER',
} as const;

/** Roles from Master Data that Core gives more than a look. */
export const CORE_ROLE = {
  MASTER_DATA_ADMIN: 'MASTER_DATA_ADMIN',
  FINANCE_MANAGER: 'FINANCE_MANAGER',
  PURCHASE_BUYER: 'PURCHASE_BUYER',
  PURCHASE_MANAGER: 'PURCHASE_MANAGER',
} as const;

/** Events Core publishes (CLAUDE.md → Phase 3 · Events Core publishes). */
export const CORE_EVENT = {
  ITEM_CREATED: 'mdm.item.created',
  ITEM_UPDATED: 'mdm.item.updated',
  ITEM_DELETED: 'mdm.item.deleted',
  CUSTOMER_CREATED: 'mdm.customer.created',
  CUSTOMER_UPDATED: 'mdm.customer.updated',
  CUSTOMER_DELETED: 'mdm.customer.deleted',
  SUPPLIER_CREATED: 'mdm.supplier.created',
  SUPPLIER_UPDATED: 'mdm.supplier.updated',
  SUPPLIER_DELETED: 'mdm.supplier.deleted',
  PRICE_LIST_UPDATED: 'mdm.price_list.updated',
  PRICE_LIST_DELETED: 'mdm.price_list.deleted',
  PACKAGE_UPDATED: 'mdm.package.updated',
  PACKAGE_DELETED: 'mdm.package.deleted',
  /** A package's copy added to gift events and Sales' vouchers (28 Dec 2026); Sales listens. */
  PACKAGE_DUPLICATED: 'mdm.package.duplicated',
  GIFT_EVENT_UPDATED: 'mdm.gift_event.updated',
  GIFT_EVENT_DELETED: 'mdm.gift_event.deleted',
  TAX_CODE_UPDATED: 'mdm.tax_code.updated',
  TAX_CODE_DELETED: 'mdm.tax_code.deleted',
  UOM_UPDATED: 'mdm.uom.updated',
  UOM_DELETED: 'mdm.uom.deleted',
  WAREHOUSE_UPDATED: 'mdm.warehouse.updated',
  WAREHOUSE_DELETED: 'mdm.warehouse.deleted',
  REFERENCE_UPDATED: 'mdm.reference.updated',
  REFERENCE_DELETED: 'mdm.reference.deleted',
} as const;
