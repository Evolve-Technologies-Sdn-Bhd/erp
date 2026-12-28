/**
 * Where a master-data record is used (CLAUDE.md → Phase 3 · Record-usage check). Core asks; each module that keeps
 * documents answers from its own tables through a registered provider. The platform only collects the answers: what
 * "open" means is decided by each module, what may be deleted or blocked by Core. Configuration asks the same about
 * a branch (Phase 4, rule 6).
 */

export const USAGE_KINDS = ['ITEM', 'CUSTOMER', 'SUPPLIER', 'UOM', 'TAX_CODE', 'PRICE_LIST', 'WAREHOUSE', 'PACKAGE'] as const;
/** Master data Core asks about. */
export type UsageKind = (typeof USAGE_KINDS)[number];
/** Any record a provider can be asked about: master data, or a branch for Configuration. */
export type RecordKind = UsageKind | 'BRANCH';

export interface UsageQuery {
  tenantId: string;
  kind: RecordKind;
  /** Business code (CH-DIN-01, C-0012, SST10 …). Codes never change, so documents are matched on them. */
  code: string;
}

/** A document that uses the record and is still open. */
export interface OpenDocument {
  module: string;
  docType: string;
  /** "Sales order" */
  docTypeLabel: string;
  docNo: string;
  status: string;
  /** "Pending approval" */
  statusLabel: string;
}

/** Something other than a document that points to the record, e.g. Sales' excluded items. */
export interface UsageReference {
  module: string;
  /** "Excluded items" */
  label: string;
  count: number;
}

/**
 * A record of another module that names this one and may be told about a copy of it, e.g. Sales' vouchers that list a
 * package (28 Dec 2026). Shown only: it never stops a delete or a block, unlike references.
 */
export interface RelatedRecord {
  module: string;
  /** VOUCHER, REBATE */
  type: string;
  /** "Voucher", "Cash rebate" */
  typeLabel: string;
  code: string;
  name: string;
  statusLabel: string;
}

/** One module's answer. */
export interface ModuleUsage {
  module: string;
  /** Documents of any status that use the record. A document with revisions counts once. */
  documents: number;
  open: OpenDocument[];
  references: UsageReference[];
  /** Records that name this one and are still running; left out when there are none. */
  related?: RelatedRecord[];
}

/** A module that keeps documents and can say where a record is used. Read only. */
export interface RecordUsageProvider {
  readonly module: string;
  usage(query: UsageQuery): Promise<ModuleUsage>;
}

/** Every module's answer together. */
export interface RecordUsage {
  kind: RecordKind;
  code: string;
  documents: number;
  open: OpenDocument[];
  references: UsageReference[];
  /** Every module's related records; left out when there are none. */
  related?: RelatedRecord[];
  modules: { module: string; documents: number; open: number }[];
}
