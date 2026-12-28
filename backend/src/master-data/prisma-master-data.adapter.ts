import { Injectable } from '@nestjs/common';
import type { MdmCustomer, MdmItem, MdmPackage, MdmSupplier, Prisma } from '@prisma/client';
import { ClockService } from '../platform/clock/clock.service';
import { branchCodesInOrder, rolesOn } from '../platform/context/assignment.rules';
import { PrismaService } from '../platform/prisma/prisma.service';
import { latestValidByKey } from './master-data.rules';
import type {
  MasterDataPort,
  MdBranch,
  MdCompany,
  MdContractPrice,
  MdCustomer,
  MdCustomerRow,
  MdItem,
  MdPrice,
  MdPriceList,
  MdSupplier,
  MdLocation,
  MdGiftEvent,
  MdPackage,
  MdTaxCode,
  MdUser,
  MdWarehouse,
  SearchOptions,
} from './master-data.port';

const isoDate = (d: Date) => d.toISOString().slice(0, 10);
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

/** Users and branches are kept by Configuration (sys_ tables since Phase 4); the port gives the same answers as before. */
const USER_INCLUDE = {
  roles: { orderBy: { sortOrder: 'asc' }, select: { validFrom: true, validUntil: true, role: { select: { code: true } } } },
  // An inactive branch is not one the user can work in, so it never becomes their default (Phase 4, rule 6).
  branches: { where: { branch: { isActive: true } }, select: { isDefault: true, branch: { select: { code: true } } } },
} satisfies Prisma.SysUserInclude;

type UserRow = Prisma.SysUserGetPayload<{ include: typeof USER_INCLUDE }>;

function toUser(row: UserRow, today: Date): MdUser {
  return {
    id: row.id,
    tenantId: row.tenantId,
    code: row.code,
    name: row.name,
    email: row.email,
    roles: rolesOn(row.roles.map((r) => ({ code: r.role.code, validFrom: r.validFrom, validUntil: r.validUntil })), today),
    branchCodes: branchCodesInOrder(row.branches.map((b) => ({ code: b.branch.code, isDefault: b.isDefault }))),
    department: row.department,
    jobTitle: row.jobTitle,
    salesGroup: row.salesGroup,
    isActive: row.isActive,
  };
}

function toSupplier(row: MdmSupplier): MdSupplier {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    shortName: row.shortName,
    email: row.email,
    paymentTermDays: row.paymentTermDays,
    currency: row.currency,
    isWalkIn: row.isWalkIn,
    status: row.status,
  };
}

function toItem(row: MdmItem): MdItem {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    itemGroup: row.itemGroup,
    type: row.type,
    uomCode: row.purchaseUom ?? row.baseUom,
    purchaseTaxCode: row.purchaseTaxCode,
    preferredSupplierCode: row.preferredSupplierCode,
    reorderLevel: row.reorderLevel?.toFixed(4) ?? null,
    serviceIntervalMonths: row.serviceIntervalMonths ?? null,
    warrantyMonths: row.warrantyMonths ?? null,
    hasTag: row.hasTag,
    pictureId: row.pictureId ?? null,
    description: row.description ?? null,
    warrantyNotifyTo: row.warrantyNotifyTo ?? null,
    warrantyNotifyDays: row.warrantyNotifyDays ?? null,
    packSize: row.packSize.toFixed(4),
    isPurchasable: row.isPurchasable,
    isBuyToOrder: row.isBuyToOrder,
    isSellable: row.isSellable,
    salesUomCode: row.salesUom ?? row.baseUom,
    salesTaxCode: row.salesTaxCode,
    barcode: row.barcode,
    standardCost: row.standardCost?.toFixed(4) ?? null,
    status: row.status,
  };
}

function toCustomer(row: MdmCustomer): MdCustomer {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    tin: row.tin,
    billingAddress: row.billingAddress,
    deliveryAddress: row.deliveryAddress,
    contactName: row.contactName,
    email: row.email,
    phone: row.phone,
    category: row.category,
    area: row.area,
    postcode: row.postcode,
    state: row.state,
    branchCode: row.branchCode,
    defaultAgentCode: row.defaultAgentCode,
    creditTermDays: row.creditTermDays,
    creditLimit: row.creditLimit?.toFixed(2) ?? null,
    overdueLimit: row.overdueLimit?.toFixed(2) ?? null,
    creditScope: row.creditScope,
    priceListCode: row.priceListCode,
    taxMode: row.taxMode === 'INCLUSIVE' ? 'INCLUSIVE' : 'EXCLUSIVE',
    isCash: row.isCash,
    status: row.status,
  };
}

/**
 * Phase 1 adapter: reads the local mdm_ tables, which Core writes, and the users and branches Configuration keeps.
 * Outside Core and Configuration, the only class allowed to query them.
 */
@Injectable()
export class PrismaMasterDataAdapter implements MasterDataPort {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
  ) {}

  async findUserByCode(tenantId: string, code: string): Promise<MdUser | null> {
    const row = await this.prisma.sysUser.findUnique({ where: { tenantId_code: { tenantId, code } }, include: USER_INCLUDE });
    return row ? toUser(row, this.clock.todayDate()) : null;
  }

  async listUsers(tenantId: string): Promise<MdUser[]> {
    const rows = await this.prisma.sysUser.findMany({ where: { tenantId }, orderBy: { name: 'asc' }, include: USER_INCLUDE });
    const today = this.clock.todayDate();
    return rows.map((row) => toUser(row, today));
  }

  async listAreas(tenantId: string): Promise<string[]> {
    const rows = await this.prisma.mdmArea.findMany({ where: { tenantId, isActive: true }, orderBy: { name: 'asc' }, select: { name: true } });
    return rows.map((r) => r.name);
  }

  async customerAreaRequired(tenantId: string): Promise<boolean> {
    // Core's Customer Settings row (core/settings/customer-settings.rules.ts, key core.customers), read only.
    const row = await this.prisma.sysSetting.findUnique({ where: { tenantId_key: { tenantId, key: 'core.customers' } }, select: { value: true } });
    const value = row?.value;
    return Boolean(value && typeof value === 'object' && (value as Record<string, unknown>).areaNotBranch === true);
  }

  async findPostcode(tenantId: string, postcode: string): Promise<{ postcode: string; state: string; area: string; locations: string[] } | null> {
    if (!/^\d{5}$/.test(postcode.trim())) return null;
    const rows = await this.prisma.mdmPostcode.findMany({ where: { tenantId, postcode: postcode.trim() }, select: { location: true, state: true, areaName: true } });
    if (!rows.length) return null;
    return { postcode: postcode.trim(), state: rows[0]!.state, area: rows[0]!.areaName, locations: [...new Set(rows.map((r) => r.location))].sort((a, b) => a.localeCompare(b)) };
  }

  async customerPostcodeRequired(tenantId: string): Promise<boolean> {
    // Core's Customer Settings row (core/settings/customer-settings.rules.ts), read only.
    const row = await this.prisma.sysSetting.findUnique({ where: { tenantId_key: { tenantId, key: 'core.customers' } }, select: { value: true } });
    const value = row?.value;
    return Boolean(value && typeof value === 'object' && (value as Record<string, unknown>).postcodeRequired === true);
  }

  async listPackageCategoryOrder(tenantId: string): Promise<string[]> {
    return (await this.prisma.mdmPackageCategory.findMany({ where: { tenantId }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: { name: true } })).map((c) => c.name);
  }

  async listTechnicianGroups(tenantId: string): Promise<{ name: string; description: string | null; kind: string; isActive: boolean }[]> {
    return this.prisma.mdmTechnicianGroup.findMany({ where: { tenantId }, orderBy: { name: 'asc' }, select: { name: true, description: true, kind: true, isActive: true } });
  }

  async listAreaCodes(tenantId: string): Promise<{ name: string; code: string | null }[]> {
    return this.prisma.mdmArea.findMany({ where: { tenantId }, orderBy: { name: 'asc' }, select: { name: true, code: true } });
  }

  async listSalesGroups(tenantId: string): Promise<string[]> {
    const rows = await this.prisma.mdmSalesGroup.findMany({ where: { tenantId, isActive: true }, orderBy: { name: 'asc' }, select: { name: true } });
    return rows.map((r) => r.name);
  }

  async listRoles(tenantId: string): Promise<{ code: string; name: string }[]> {
    return this.prisma.sysRole.findMany({ where: { tenantId }, orderBy: { name: 'asc' }, select: { code: true, name: true } });
  }

  async listBranches(tenantId: string): Promise<MdBranch[]> {
    const rows = await this.prisma.sysBranch.findMany({
      where: { tenantId },
      orderBy: { code: 'asc' },
      select: { id: true, code: true, name: true, isActive: true, parentId: true, docPrefix: true },
    });
    const codeOf = new Map(rows.map((r) => [r.id, r.code]));
    return rows.map((r) => ({ code: r.code, name: r.name, isActive: r.isActive, parentCode: (r.parentId && codeOf.get(r.parentId)) || null, docPrefix: r.docPrefix }));
  }

  async findCompanyOfBranch(tenantId: string, branchCode: string): Promise<MdCompany | null> {
    const branch = await this.prisma.sysBranch.findFirst({
      where: { tenantId, code: branchCode },
      select: {
        address: true,
        phone: true,
        email: true,
        legalEntity: { select: { legalName: true, registrationNo: true, tin: true, salesTaxNo: true, serviceTaxNo: true, address: true, phone: true, email: true, bankName: true, bankAccountNo: true, paymentNote: true } },
      },
    });
    return branch ? { ...branch.legalEntity, branchAddress: branch.address, branchPhone: branch.phone, branchEmail: branch.email } : null;
  }

  async listSuppliers(tenantId: string, codes?: string[]): Promise<MdSupplier[]> {
    const rows = await this.prisma.mdmSupplier.findMany({
      where: { tenantId, ...(codes && { code: { in: codes } }) },
      orderBy: { code: 'asc' },
    });
    return rows.map(toSupplier);
  }

  async listPurchasableItems(tenantId: string): Promise<MdItem[]> {
    const rows = await this.prisma.mdmItem.findMany({
      where: { tenantId, isPurchasable: true, status: 'ACTIVE' },
      orderBy: { code: 'asc' },
    });
    return rows.map(toItem);
  }

  async findSupplier(tenantId: string, code: string): Promise<MdSupplier | null> {
    const row = await this.prisma.mdmSupplier.findUnique({ where: { tenantId_code: { tenantId, code } } });
    return row ? toSupplier(row) : null;
  }

  async searchSuppliers(tenantId: string, options: SearchOptions & { activeOnly?: boolean }): Promise<MdSupplier[]> {
    const q = options.q?.trim();
    const rows = await this.prisma.mdmSupplier.findMany({
      where: {
        tenantId,
        ...(options.activeOnly && { status: 'ACTIVE' }),
        ...(q && { OR: [{ code: { contains: q } }, { name: { contains: q } }, { shortName: { contains: q } }] }),
      },
      orderBy: { name: 'asc' },
      take: options.limit ?? 20,
    });
    return rows.map(toSupplier);
  }

  async findItems(tenantId: string, codes: string[]): Promise<MdItem[]> {
    if (codes.length === 0) return [];
    const rows = await this.prisma.mdmItem.findMany({ where: { tenantId, code: { in: codes } } });
    return rows.map(toItem);
  }

  async searchPurchasableItems(tenantId: string, options: SearchOptions): Promise<MdItem[]> {
    const q = options.q?.trim();
    const rows = await this.prisma.mdmItem.findMany({
      where: {
        tenantId,
        isPurchasable: true,
        status: 'ACTIVE',
        ...(q && { OR: [{ code: { contains: q } }, { name: { contains: q } }] }),
      },
      orderBy: { code: 'asc' },
      take: options.limit ?? 20,
    });
    return rows.map(toItem);
  }

  async listWarehouses(tenantId: string, branchCode?: string): Promise<MdWarehouse[]> {
    return this.prisma.mdmWarehouse.findMany({
      where: { tenantId, ...(branchCode && { branchCode }) },
      orderBy: { code: 'asc' },
      select: { code: true, name: true, branchCode: true, isActive: true },
    });
  }

  async listLocations(tenantId: string, warehouseCode?: string): Promise<MdLocation[]> {
    return this.prisma.mdmLocation.findMany({
      where: { tenantId, ...(warehouseCode && { warehouseCode }) },
      orderBy: { code: 'asc' },
      select: { code: true, name: true, warehouseCode: true, isActive: true },
    });
  }

  /** The rate in force today: tax codes keep one row per rate period (SRS BR-TAX-006). */
  async listTaxCodes(tenantId: string): Promise<MdTaxCode[]> {
    const today = this.clock.todayDate();
    const rows = await this.prisma.mdmTaxCode.findMany({
      where: { tenantId, isActive: true, validFrom: { lte: today } },
      orderBy: [{ code: 'asc' }, { validFrom: 'asc' }],
    });
    return latestValidByKey(rows, (r) => r.code, today).map((r) => ({ code: r.code, name: r.name, rate: r.rate.toFixed(4) }));
  }

  async listContractPrices(
    tenantId: string,
    filter: { supplierCode?: string; itemCodes?: string[]; onDate: string },
  ): Promise<MdContractPrice[]> {
    const on = day(filter.onDate);
    const rows = await this.prisma.mdmContractPrice.findMany({
      where: {
        tenantId,
        ...(filter.supplierCode && { supplierCode: filter.supplierCode }),
        ...(filter.itemCodes && { itemCode: { in: filter.itemCodes } }),
        validFrom: { lte: on },
        OR: [{ validTo: null }, { validTo: { gte: on } }],
      },
    });
    return rows.map((r) => ({
      itemCode: r.itemCode,
      supplierCode: r.supplierCode,
      unitPrice: r.unitPrice.toFixed(4),
      validFrom: isoDate(r.validFrom),
      validTo: r.validTo ? isoDate(r.validTo) : null,
    }));
  }

  // ── Sales ──

  async findCustomer(tenantId: string, code: string): Promise<MdCustomer | null> {
    const row = await this.prisma.mdmCustomer.findUnique({ where: { tenantId_code: { tenantId, code } } });
    return row ? toCustomer(row) : null;
  }

  async listCustomers(tenantId: string, codes?: string[]): Promise<MdCustomer[]> {
    const rows = await this.prisma.mdmCustomer.findMany({ where: { tenantId, ...(codes && { code: { in: codes } }) }, orderBy: { name: 'asc' } });
    return rows.map(toCustomer);
  }

  async listCustomerGroupsInUse(tenantId: string): Promise<string[]> {
    const rows = await this.prisma.mdmCustomer.findMany({ where: { tenantId, category: { not: null } }, distinct: ['category'], select: { category: true }, orderBy: { category: 'asc' } });
    return rows.map((r) => r.category).filter((c): c is string => Boolean(c));
  }

  async listCustomerCodesInGroup(tenantId: string, group: string): Promise<string[]> {
    return (await this.prisma.mdmCustomer.findMany({ where: { tenantId, category: group }, select: { code: true } })).map((r) => r.code);
  }

  async searchCustomers(tenantId: string, options: SearchOptions & { activeOnly?: boolean }): Promise<MdCustomer[]> {
    const q = options.q?.trim();
    const rows = await this.prisma.mdmCustomer.findMany({
      where: {
        tenantId,
        ...(options.activeOnly && { status: 'ACTIVE' as const }),
        ...(q && { OR: [{ code: { contains: q } }, { name: { contains: q } }] }),
      },
      orderBy: { name: 'asc' },
      take: options.limit ?? 20,
    });
    return rows.map(toCustomer);
  }

  async pageCustomers(
    tenantId: string,
    options: { q?: string; status?: MdCustomer['status']; skip: number; take: number },
  ): Promise<{ items: MdCustomerRow[]; total: number; counts: Record<MdCustomer['status'], number> }> {
    const words = (options.q ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 8);
    const base: Prisma.MdmCustomerWhereInput = {
      tenantId,
      isCash: false,
      ...(words.length > 0 && {
        AND: words.map((w) => ({
          OR: [
            { code: { contains: w } }, { name: { contains: w } }, { tin: { contains: w } }, { phone: { contains: w } },
            { billingAddress: { contains: w } }, { deliveryAddress: { contains: w } }, { area: { contains: w } },
          ],
        })),
      }),
    };
    const where: Prisma.MdmCustomerWhereInput = { ...base, ...(options.status && { status: options.status }) };
    const [rows, total, grouped] = await Promise.all([
      this.prisma.mdmCustomer.findMany({ where, orderBy: [{ name: 'asc' }, { code: 'asc' }], skip: options.skip, take: options.take }),
      this.prisma.mdmCustomer.count({ where }),
      this.prisma.mdmCustomer.groupBy({ by: ['status'], where: base, _count: { _all: true } }),
    ]);
    const counts: Record<MdCustomer['status'], number> = { ACTIVE: 0, PROSPECT: 0, BLOCKED: 0 };
    for (const g of grouped) counts[g.status] = g._count._all;
    return { items: rows.map((r) => ({ ...toCustomer(r), toComplete: r.toComplete })), total, counts };
  }

  async listPriceLists(tenantId: string): Promise<MdPriceList[]> {
    return this.prisma.mdmPriceList.findMany({
      where: { tenantId, isActive: true },
      orderBy: { code: 'asc' },
      select: { code: true, name: true, currency: true, taxInclusive: true },
    });
  }

  async listPrices(tenantId: string, filter: { priceListCode: string; itemCodes?: string[]; onDate: string }): Promise<MdPrice[]> {
    const on = day(filter.onDate);
    const list = await this.prisma.mdmPriceList.findFirst({
      where: { tenantId, code: filter.priceListCode, isActive: true, validFrom: { lte: on }, OR: [{ validTo: null }, { validTo: { gte: on } }] },
    });
    if (!list) return [];
    // Dated prices (SRS BR-PRC-003/004): per item and unit, the newest row that has started by the date.
    const rows = await this.prisma.mdmPriceListItem.findMany({
      where: { tenantId, priceListCode: list.code, validFrom: { lte: on }, ...(filter.itemCodes && { itemCode: { in: filter.itemCodes } }) },
      orderBy: [{ validFrom: 'asc' }, { itemCode: 'asc' }, { uomCode: 'asc' }],
    });
    return latestValidByKey(rows, (r) => `${r.itemCode}|${r.uomCode}`, on).map((r) => ({
      priceListCode: r.priceListCode,
      itemCode: r.itemCode,
      uomCode: r.uomCode,
      unitPrice: r.unitPrice.toFixed(4),
    }));
  }

  async searchSellableItems(tenantId: string, options: SearchOptions & { itemGroup?: string; sellableOnly?: boolean }): Promise<MdItem[]> {
    const q = options.q?.trim();
    const rows = await this.prisma.mdmItem.findMany({
      where: {
        tenantId,
        status: 'ACTIVE',
        ...(options.sellableOnly !== false && { isSellable: true }),
        ...(options.itemGroup && { itemGroup: options.itemGroup }),
        ...(q && { OR: [{ code: { contains: q } }, { name: { contains: q } }, { barcode: q }] }),
      },
      orderBy: { code: 'asc' },
      take: options.limit ?? 20,
    });
    return rows.map(toItem);
  }

  async findPackage(tenantId: string, code: string): Promise<MdPackage | null> {
    const row = await this.prisma.mdmPackage.findUnique({ where: { tenantId_code: { tenantId, code } } });
    return row ? (await this.withLines(tenantId, [row]))[0]! : null;
  }

  async listRunningPackages(tenantId: string, onDate: string): Promise<MdPackage[]> {
    const on = day(onDate);
    const rows = await this.prisma.mdmPackage.findMany({
      where: {
        tenantId,
        runsFrom: { lte: on },
        AND: [{ OR: [{ runsUntil: null }, { runsUntil: { gte: on } }] }, { OR: [{ endedOn: null }, { endedOn: { gte: on } }] }],
      },
      orderBy: { code: 'asc' },
    });
    return this.withLines(tenantId, rows);
  }

  async listRunningGiftEvents(tenantId: string, onDate: string): Promise<MdGiftEvent[]> {
    const on = day(onDate);
    const rows = await this.prisma.mdmGiftEvent.findMany({
      where: { tenantId, runsFrom: { lte: on }, OR: [{ runsUntil: null }, { runsUntil: { gte: on } }] },
      orderBy: { code: 'asc' },
    });
    return this.giftEventsWithLines(tenantId, rows);
  }

  async listOpenFairs(tenantId: string, onDate: string): Promise<MdGiftEvent[]> {
    const on = day(onDate);
    const rows = await this.prisma.mdmGiftEvent.findMany({
      // Fairs (8 Dec 2026): events given per package on Fair orders; an order picks one.
      where: { tenantId, giftBy: 'PACKAGE', appliesTo: 'FAIR', runsFrom: { lte: on }, OR: [{ validUntil: { gte: on } }, { validUntil: null, runsUntil: { gte: on } }, { validUntil: null, runsUntil: null }] },
      orderBy: [{ runsFrom: 'asc' }, { code: 'asc' }],
    });
    return this.giftEventsWithLines(tenantId, rows);
  }

  private async giftEventsWithLines(tenantId: string, rows: Prisma.MdmGiftEventGetPayload<object>[]): Promise<MdGiftEvent[]> {
    if (!rows.length) return [];
    const codes = rows.map((r) => r.code);
    const [gifts, packages] = await Promise.all([
      this.prisma.mdmGiftEventItem.findMany({ where: { tenantId, eventCode: { in: codes } }, orderBy: { sortOrder: 'asc' } }),
      this.prisma.mdmGiftEventPackage.findMany({ where: { tenantId, eventCode: { in: codes } } }),
    ]);
    return rows.map((r) => ({
      code: r.code,
      name: r.name,
      runsFrom: isoDate(r.runsFrom),
      runsUntil: r.runsUntil ? isoDate(r.runsUntil) : null,
      validUntil: r.validUntil ? isoDate(r.validUntil) : null,
      allPackages: r.allPackages,
      packageCodes: packages.filter((p) => p.eventCode === r.code).map((p) => p.packageCode),
      gifts: gifts.filter((g) => g.eventCode === r.code).map((g) => ({ itemCode: g.itemCode, qty: g.qty.toFixed(4), uomCode: g.uomCode })),
      giftBy: r.giftBy === 'ORDER_AMOUNT' ? 'ORDER_AMOUNT' : 'PACKAGE',
      minAmount: r.minAmount?.toFixed(2) ?? null,
      amountBasis: r.amountBasis === 'WITH_TAX' ? 'WITH_TAX' : r.amountBasis === 'BEFORE_TAX' ? 'BEFORE_TAX' : null,
      appliesTo: r.appliesTo === 'ALL' || r.appliesTo === 'OTHER' ? r.appliesTo : 'FAIR',
    }));
  }

  private async withLines(tenantId: string, rows: MdmPackage[]): Promise<MdPackage[]> {
    if (!rows.length) return [];
    const codes = rows.map((r) => r.code);
    const order = [{ sortOrder: 'asc' as const }, { itemCode: 'asc' as const }];
    const [items, gifts] = await Promise.all([
      this.prisma.mdmPackageItem.findMany({ where: { tenantId, packageCode: { in: codes } }, orderBy: order }),
      this.prisma.mdmPackageGift.findMany({ where: { tenantId, packageCode: { in: codes } }, orderBy: order }),
    ]);
    const line = (l: { itemCode: string; qty: Prisma.Decimal; uomCode: string; warrantyMonths?: number | null }) => ({ itemCode: l.itemCode, qty: l.qty.toFixed(4), uomCode: l.uomCode, warrantyMonths: l.warrantyMonths ?? null });
    return rows.map((r) => ({
      code: r.code,
      name: r.name,
      uomCode: r.uomCode,
      salesTaxCode: r.salesTaxCode,
      priceListCode: r.priceListCode,
      packagePrice: r.packagePrice.toFixed(2),
      giftRule: r.giftRule as MdPackage['giftRule'],
      giftChoose: r.giftChoose,
      runsFrom: isoDate(r.runsFrom),
      runsUntil: r.runsUntil ? isoDate(r.runsUntil) : null,
      endedOn: r.endedOn ? isoDate(r.endedOn) : null,
      category: r.category,
      terms: r.terms,
      pictureId: r.pictureId,
      items: items.filter((i) => i.packageCode === r.code).map(line),
      gifts: gifts.filter((g) => g.packageCode === r.code).map(line),
    }));
  }
}
