import { Injectable } from '@nestjs/common';
import { ClockService } from '../../platform/clock/clock.service';
import type { RequestContext } from '../../platform/context/request-context';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { CORE_ENTITY } from '../core.constants';
import { ACTIVE_ORDER, buildAttention, statusParts, taxCodeCounts, type IdentityGaps } from './dashboard.rules';

interface CustomerCounts {
  byStatus: { value: string; count: number }[];
  toComplete: number;
  gaps: IdentityGaps;
}

const ITEM_ORDER = [
  { key: 'ACTIVE', label: 'Active' },
  { key: 'BLOCKED', label: 'Blocked' },
  { key: 'DISCONTINUED', label: 'Discontinued' },
];
const CUSTOMER_ORDER = [
  { key: 'ACTIVE', label: 'Active' },
  { key: 'PROSPECT', label: 'Prospect' },
  { key: 'BLOCKED', label: 'Blocked' },
];
const SUPPLIER_ORDER = [
  { key: 'ACTIVE', label: 'Active' },
  { key: 'BLOCKED', label: 'Blocked' },
];

/** C01 · Core home: how many of each kind there are, by status, what needs attention and what changed last. */
@Injectable()
export class CoreDashboardQuery {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
  ) {}

  async summary(ctx: RequestContext) {
    const where = { tenantId: ctx.tenantId };
    const all = { _all: true } as const;
    const [items, customers, suppliers, priceLists, taxCodes, uoms, warehouses, locations, recent] = await Promise.all([
      this.prisma.mdmItem.groupBy({ by: ['status'], where, _count: all }),
      this.customerCounts(ctx.tenantId),
      this.prisma.mdmSupplier.groupBy({ by: ['status'], where, _count: all }),
      this.prisma.mdmPriceList.groupBy({ by: ['isActive'], where, _count: all }),
      this.prisma.mdmTaxCode.findMany({ where, select: { code: true, isActive: true, validFrom: true, validTo: true } }),
      this.prisma.mdmUom.groupBy({ by: ['isActive'], where, _count: all }),
      this.prisma.mdmWarehouse.groupBy({ by: ['isActive'], where, _count: all }),
      this.prisma.mdmLocation.count({ where }),
      this.prisma.sysActivity.findMany({
        where: { tenantId: ctx.tenantId, entityType: { in: Object.values(CORE_ENTITY) } },
        orderBy: { createdAt: 'desc' },
        take: 8,
      }),
    ]);
    const status = (rows: { status: string; _count: { _all: number } }[]) => rows.map((r) => ({ value: r.status, count: r._count._all }));
    const active = (rows: { isActive: boolean; _count: { _all: number } }[]) => rows.map((r) => ({ value: r.isActive, count: r._count._all }));

    return {
      cards: [
        { key: 'items', label: 'Items', to: '/core/items', ...statusParts(status(items), ITEM_ORDER) },
        { key: 'customers', label: 'Customers', to: '/core/customers', ...statusParts(customers.byStatus, CUSTOMER_ORDER) },
        { key: 'suppliers', label: 'Suppliers', to: '/core/suppliers', ...statusParts(status(suppliers), SUPPLIER_ORDER) },
        { key: 'price-lists', label: 'Price lists', to: '/core/price-lists', ...statusParts(active(priceLists), ACTIVE_ORDER) },
        { key: 'tax-codes', label: 'Tax codes', to: '/core/tax-codes', ...statusParts(taxCodeCounts(taxCodes, this.clock.todayDate()), ACTIVE_ORDER) },
        { key: 'uoms', label: 'Units of measure', to: '/core/uoms', ...statusParts(active(uoms), ACTIVE_ORDER) },
        { key: 'warehouses', label: 'Warehouses', to: '/core/warehouses', ...statusParts(active(warehouses), ACTIVE_ORDER), note: `${locations} locations` },
      ],
      attention: await this.attention(ctx.tenantId, customers),
      recent: recent.map((a) => ({
        at: a.createdAt.toISOString(),
        userName: a.userName,
        entityType: a.entityType,
        entityId: a.entityId,
        code: a.docNo,
        message: a.message,
      })),
    };
  }

  /**
   * Every customer number the home shows, from two grouped counts that read only mdm_customer_home_idx (9 Dec 2026: with
   * 45k customers, three separate scans and the active customers' rows loaded to count their gaps took over a second).
   * Blank TINs and ID numbers are stored as NULL, so COUNT(tin) counts those who have one.
   */
  private async customerCounts(tenantId: string): Promise<CustomerCounts> {
    const rows = await this.prisma.mdmCustomer.groupBy({ by: ['status', 'isCash', 'toComplete'], where: { tenantId }, _count: { _all: true, tin: true, idNumber: true } });
    const byStatus = new Map<string, number>();
    let toComplete = 0, active = 0, withTin = 0, withId = 0;
    for (const r of rows) {
      byStatus.set(r.status, (byStatus.get(r.status) ?? 0) + r._count._all);
      if (r.toComplete) toComplete += r._count._all;
      if (r.status === 'ACTIVE' && !r.isCash) {
        active += r._count._all;
        withTin += r._count.tin;
        withId += r._count.idNumber;
      }
    }
    const noTin = active - withTin;
    const noId = active - withId;
    // Missing both: when nobody (or everybody) has a TIN, it follows from the ID numbers, and the other way round.
    // Only when both are mixed is it counted (households have no TIN, so for most companies it never is).
    const both =
      noTin === active ? noId : noId === active ? noTin : noTin === 0 || noId === 0 ? 0
      : await this.prisma.mdmCustomer.count({ where: { tenantId, status: 'ACTIVE', isCash: false, tin: null, idNumber: null } });
    return {
      byStatus: [...byStatus].map(([value, count]) => ({ value, count })),
      toComplete,
      gaps: { gaps: noTin + noId - both, noTin, noId, neither: both },
    };
  }

  /** *Needs attention*: gaps that LHDN e-Invoices or buyers will trip over. Nothing here blocks Purchase or Sales. */
  private async attention(tenantId: string, customers: CustomerCounts) {
    const [itemsWithoutClassification, suppliers, noSupplier, itemGroups, categories, areas] = await Promise.all([
      this.prisma.mdmItem.count({ where: { tenantId, status: 'ACTIVE', OR: [{ einvoiceClassification: null }, { einvoiceClassification: '' }] } }),
      this.prisma.mdmSupplier.findMany({ where: { tenantId, status: 'ACTIVE', isWalkIn: false }, select: { code: true, tin: true, regNo: true }, orderBy: { code: 'asc' } }),
      this.prisma.mdmItem.findMany({
        where: { tenantId, status: 'ACTIVE', isPurchasable: true, OR: [{ preferredSupplierCode: null }, { preferredSupplierCode: '' }] },
        select: { code: true },
        orderBy: { code: 'asc' },
      }),
      this.prisma.mdmItemGroup.findMany({ where: { tenantId, isActive: true }, select: { name: true } }),
      this.prisma.mdmCustomerCategory.findMany({ where: { tenantId, isActive: true }, select: { name: true } }),
      this.prisma.mdmArea.findMany({ where: { tenantId, isActive: true }, select: { name: true } }),
    ]);
    return buildAttention({
      itemsWithoutClassification,
      suppliers: suppliers.map((s) => ({ code: s.code, tin: s.tin, idNumber: s.regNo })),
      customerGaps: customers.gaps,
      purchasableWithoutSupplier: noSupplier.map((i) => i.code),
      itemGroups: itemGroups.map((g) => g.name),
      customerCategories: categories.map((c) => c.name),
      areas: areas.map((a) => a.name),
      customersToComplete: customers.toComplete,
    });
  }
}
