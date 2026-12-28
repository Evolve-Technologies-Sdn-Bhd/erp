import { Inject, Injectable } from '@nestjs/common';
import { MASTER_DATA_PORT, type MasterDataPort } from '../../master-data/master-data.port';
import { PermissionRegistry } from '../../platform/context/permission.registry';
import type { RequestContext } from '../../platform/context/request-context';
import { NotFoundError } from '../../platform/http/errors';
import type { Tx } from '../../platform/prisma/prisma.service';
import { asSystem } from '../../platform/scope/data-scope';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { CORE_PERMISSIONS as P } from '../core.permissions';
import {
  daysChangeError,
  defaultsText,
  LIST_WORDS,
  lookAlikeWarning,
  referenceDeleteRefusal,
  renameError,
  TECHNICIAN_GROUP_KIND_LABEL,
  usedByText,
  type ItemGroupDefaults,
  type ReferenceList,
  type ReferenceUse,
  type TechnicianGroupKind,
} from './reference.rules';

/** The columns every reference table has; credit terms add days. */
export interface ReferenceRow {
  id: string;
  name: string;
  days?: number;
  code?: string | null;
  description?: string | null;
  kind?: string;
  sortOrder?: number;
  isActive: boolean;
  version: number;
  defaultType?: string | null;
  defaultCanBuy?: boolean | null;
  defaultPurchaseTax?: string | null;
  defaultCanSell?: boolean | null;
  defaultSalesTax?: string | null;
  defaultHasTag?: boolean | null;
}

/** The part of a Prisma delegate the reference lists use. The four tables share their shape. */
interface ReferenceDelegate {
  findMany(args: { where: object; orderBy?: object }): Promise<ReferenceRow[]>;
  findFirst(args: { where: object }): Promise<ReferenceRow | null>;
  create(args: { data: object }): Promise<ReferenceRow>;
  updateMany(args: { where: object; data: object }): Promise<{ count: number }>;
  deleteMany(args: { where: object }): Promise<{ count: number }>;
}

/** The table behind a list, in or outside a transaction. */
export function referenceTable(db: PrismaService | Tx, list: ReferenceList): ReferenceDelegate {
  const table = {
    'item-groups': db.mdmItemGroup,
    'customer-categories': db.mdmCustomerCategory,
    areas: db.mdmArea,
    'credit-terms': db.mdmCreditTerm,
    'package-categories': db.mdmPackageCategory,
    'salesman-groups': db.mdmSalesGroup,
    'technician-groups': db.mdmTechnicianGroup,
  }[list];
  return table as unknown as ReferenceDelegate;
}

/** C12 · Reference lists: the six lists with who uses each entry (counted from Core's own records). */
@Injectable()
export class ReferenceQuery {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionRegistry,
    @Inject(MASTER_DATA_PORT) private readonly masterData: MasterDataPort,
  ) {}

  async lists(ctx: RequestContext) {
    const tenantId = ctx.tenantId;
    const where = { tenantId };
    const [groups, categories, areas, terms, items, customers, suppliers, packageCategories, packages, salesGroups, users] = await Promise.all([
      this.prisma.mdmItemGroup.findMany({ where, orderBy: { name: 'asc' } }),
      this.prisma.mdmCustomerCategory.findMany({ where, orderBy: { name: 'asc' } }),
      this.prisma.mdmArea.findMany({ where, orderBy: { name: 'asc' } }),
      this.prisma.mdmCreditTerm.findMany({ where, orderBy: { days: 'asc' } }),
      this.prisma.mdmItem.findMany({ where, select: { code: true, itemGroup: true }, orderBy: { code: 'asc' } }),
      // Which entries customers use is a fact about the shared lists, not limited by the reader's data scope.
      asSystem(() => this.prisma.mdmCustomer.findMany({ where, select: { category: true, area: true, creditTermDays: true } })),
      this.prisma.mdmSupplier.findMany({ where, select: { paymentTermDays: true } }),
      this.prisma.mdmPackageCategory.findMany({ where, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
      this.prisma.mdmPackage.findMany({ where, select: { category: true } }),
      this.prisma.mdmSalesGroup.findMany({ where, orderBy: { name: 'asc' } }),
      this.masterData.listUsers(tenantId),
    ]);
    const technicianGroups = await this.prisma.mdmTechnicianGroup.findMany({ where, orderBy: { name: 'asc' } });
    const taxCodes = await this.prisma.mdmTaxCode.findMany({ where: { tenantId, isActive: true }, select: { code: true }, distinct: ['code'], orderBy: { code: 'asc' } });
    const same = (a: string | null, b: string) => (a ?? '').toLowerCase() === b.toLowerCase();
    const useOf = (list: ReferenceList, row: ReferenceRow): ReferenceUse => {
      if (list === 'item-groups') return { items: items.filter((i) => same(i.itemGroup, row.name)).length };
      if (list === 'customer-categories') return { customers: customers.filter((c) => same(c.category, row.name)).length };
      if (list === 'areas') return { customers: customers.filter((c) => same(c.area, row.name)).length };
      if (list === 'package-categories') return { packages: packages.filter((p) => same(p.category, row.name)).length };
      if (list === 'salesman-groups') return { users: users.filter((u) => same(u.salesGroup, row.name)).length };
      // Technician groups (7 Dec 2026): orders, jobs and people outside Core keep them; Core does not count them.
      if (list === 'technician-groups') return {};
      return { customers: customers.filter((c) => c.creditTermDays === row.days).length, suppliers: suppliers.filter((s) => s.paymentTermDays === row.days).length };
    };
    const shape = (list: ReferenceList, rows: ReferenceRow[]) =>
      rows.map((row) => {
        const use = useOf(list, row);
        const refusals = {
          rename: renameError(list, row.name, use),
          days: list === 'credit-terms' ? daysChangeError(row.name, use) : null,
          delete: referenceDeleteRefusal(row.name, use),
        };
        return {
          id: row.id,
          name: row.name,
          ...(list === 'credit-terms' && { days: row.days }),
          ...(list === 'areas' && { code: row.code ?? null }),
          ...(list === 'package-categories' && { sortOrder: row.sortOrder ?? 0 }),
          ...(list === 'technician-groups' && { description: row.description ?? null, kind: row.kind ?? 'INSTALLATION', kindLabel: TECHNICIAN_GROUP_KIND_LABEL[(row.kind ?? 'INSTALLATION') as TechnicianGroupKind] ?? row.kind }),
          ...(list === 'item-groups' && { defaults: groupDefaults(row), defaultsText: defaultsText(groupDefaults(row)) }),
          isActive: row.isActive,
          version: row.version,
          usedBy: usedByText(use),
          refusals: Object.fromEntries(Object.entries(refusals).filter(([, v]) => v)),
        };
      });
    return {
      lists: {
        'item-groups': shape('item-groups', groups),
        'customer-categories': shape('customer-categories', categories),
        areas: shape('areas', areas),
        'credit-terms': shape('credit-terms', terms),
        'package-categories': shape('package-categories', packageCategories),
        'salesman-groups': shape('salesman-groups', salesGroups),
        'technician-groups': shape('technician-groups', technicianGroups),
      },
      lookAlike: lookAlikeWarning(groups.map((g) => ({ name: g.name, items: items.filter((i) => same(i.itemGroup, g.name)).map((i) => i.code) }))),
      canEdit: this.permissions.has(ctx.user.roles, P.REFERENCE_EDIT),
      /** Item groups' defaults pick a tax code from these (7 Dec 2026). */
      taxCodes: taxCodes.map((t) => t.code),
    };
  }

  async load(ctx: RequestContext, list: ReferenceList, id: string): Promise<ReferenceRow> {
    const row = await referenceTable(this.prisma, list).findFirst({ where: { id, tenantId: ctx.tenantId } });
    if (!row) throw new NotFoundError(LIST_WORDS[list].one.replace(/^./, (c) => c.toUpperCase()));
    return row;
  }

  /** Who uses one entry now, for the checks on save and delete. */
  useOf(tenantId: string, list: ReferenceList, row: Pick<ReferenceRow, 'name' | 'days'>): Promise<ReferenceUse> {
    return asSystem(() => this.countUse(tenantId, list, row));
  }

  private async countUse(tenantId: string, list: ReferenceList, row: Pick<ReferenceRow, 'name' | 'days'>): Promise<ReferenceUse> {
    if (list === 'item-groups') return { items: await this.prisma.mdmItem.count({ where: { tenantId, itemGroup: row.name } }) };
    if (list === 'customer-categories') return { customers: await this.prisma.mdmCustomer.count({ where: { tenantId, category: row.name } }) };
    if (list === 'areas') return { customers: await this.prisma.mdmCustomer.count({ where: { tenantId, area: row.name } }) };
    if (list === 'package-categories') return { packages: await this.prisma.mdmPackage.count({ where: { tenantId, category: row.name } }) };
    if (list === 'salesman-groups') return { users: (await this.masterData.listUsers(tenantId)).filter((u) => (u.salesGroup ?? '').toLowerCase() === row.name.toLowerCase()).length };
    if (list === 'technician-groups') return {};
    const [customers, suppliers] = await Promise.all([
      this.prisma.mdmCustomer.count({ where: { tenantId, creditTermDays: row.days } }),
      this.prisma.mdmSupplier.count({ where: { tenantId, paymentTermDays: row.days } }),
    ]);
    return { customers, suppliers };
  }
}

/** An item group's defaults for new items, null where none is set. */
export function groupDefaults(row: Partial<ItemGroupDefaults>): ItemGroupDefaults {
  return {
    defaultType: row.defaultType ?? null,
    defaultCanBuy: row.defaultCanBuy ?? null,
    defaultPurchaseTax: row.defaultPurchaseTax ?? null,
    defaultCanSell: row.defaultCanSell ?? null,
    defaultSalesTax: row.defaultSalesTax ?? null,
    defaultHasTag: row.defaultHasTag ?? null,
  };
}
