import { Controller, Get, Inject, Param, Query } from '@nestjs/common';
import { MailSenderService } from '../../platform/mail/mail-sender.service';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';
import { STOCK_PORT, type StockPort } from '../../integration/integration.ports';
import { HeldStock } from '../shared/held-stock.service';
import { isCountedStock, MASTER_DATA_PORT, type MasterDataPort } from '../../master-data/master-data.port';
import { ClockService } from '../../platform/clock/clock.service';
import { CurrentContext, RequirePermission } from '../../platform/context/context.decorators';
import type { RequestContext } from '../../platform/context/request-context';
import { dec, toMoney, toPrice, toQty } from '../../platform/http/decimal';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { spreadPrice } from '../../master-data/package-price.rules';
import { eventsFor } from '../shared/package-lines.rules';
import { fairLabel } from '../shared/fair.rules';
import { SALES_PERMISSIONS as P } from '../sales.permissions';
import { SAL_ROLE } from '../shared/sales.constants';
import { VouchersService } from '../vouchers/vouchers.service';

class SearchQuery {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}

class ItemSearchQuery extends SearchQuery {
  @IsOptional()
  @IsString()
  @MaxLength(20)
  customerCode?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  branchCode?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  group?: string;

  /** "Only items that can be sold" (S04). Off shows not-for-sale items greyed out with the reason. */
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  sellableOnly?: boolean;
}

class PackageQuery {
  /** The order date; packages running on it are offered. Today when empty. */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Date must look like 2026-09-29.' })
  date?: string;
}

class EmailSenderQuery {
  @IsString() @MaxLength(50) template!: string;
  @IsOptional() @IsString() @MaxLength(10) branch?: string;
}

class VoucherQuery extends PackageQuery {
  /** The order being changed, whose own use is not counted. */
  @IsOptional()
  @IsUUID()
  orderId?: string;

  /** Vouchers, or cash rebates (3 Dec 2026). */
  @IsOptional()
  @IsIn(['VOUCHER', 'REBATE'])
  kind?: string;

  /** The order as the form has it, so a voucher it cannot take comes back greyed out with why (3 Dec 2026). */
  @IsOptional() @IsString() @MaxLength(10) branch?: string;
  @IsOptional() @IsString() @MaxLength(20) customer?: string;
  @IsOptional() @IsString() @MaxLength(50) deliveryArea?: string;
  /** The packages on the order, comma between. */
  @IsOptional() @IsString() @MaxLength(2000) packages?: string;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Master Data pickers for Sales screens — /api/v1/sales/lookups. Read only, through MasterDataPort. */
@Controller('sales/lookups')
@RequirePermission(P.VIEW)
export class SalesLookupsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly heldStock: HeldStock,
    private readonly vouchers: VouchersService,
    private readonly senders: MailSenderService,
    @Inject(MASTER_DATA_PORT) private readonly masterData: MasterDataPort,
    @Inject(STOCK_PORT) private readonly stock: StockPort,
  ) {}

  /** Phase 5 · vouchers an order of this date may take, when the company controls them. */
  @Get('vouchers')
  async vouchersFor(@CurrentContext() ctx: RequestContext, @Query() query: VoucherQuery) {
    // The phone app sends the customer and not the branch: the order then goes to the customer's branch.
    const branch = query.branch ?? (query.customer ? (await this.masterData.findCustomer(ctx.tenantId, query.customer))?.branchCode : undefined);
    const facts = branch
      ? await this.vouchers.orderFacts(ctx.tenantId, { branchCode: branch, customerCode: query.customer ?? null, deliveryArea: query.deliveryArea ?? null, packageCodes: (query.packages ?? '').split(',') })
      : null;
    return this.vouchers.running(ctx, query.date ?? this.clock.today(), query.orderId, query.kind === 'REBATE' ? 'REBATE' : 'VOUCHER', facts);
  }

  /** Active customers for documents (prospects and blocked customers are left out; the walk-in customer too). */
  @Get('customers')
  async customers(@CurrentContext() ctx: RequestContext, @Query() query: SearchQuery) {
    const rows = await this.masterData.searchCustomers(ctx.tenantId, { q: query.q, activeOnly: true, limit: 20 });
    return {
      items: rows.filter((c) => !c.isCash).map((c) => ({
        // The phone (28 Dec 2026): the order form fills its contact phone with it, as the phone app does.
        code: c.code, name: c.name, branchCode: c.branchCode, contactName: c.contactName, phone: c.phone, deliveryAddress: c.deliveryAddress, postcode: c.postcode, state: c.state, area: c.area,
        creditTermDays: c.creditTermDays, priceListCode: c.priceListCode, creditLimit: c.creditLimit, defaultAgentCode: c.defaultAgentCode,
      })),
    };
  }

  /**
   * S04 · Add item from Master Data: price list price, last price sold to this customer, stock at the branch,
   * and why an item cannot be added (excluded in the branch, not for sale). Out of stock only warns.
   */
  @Get('items')
  async items(@CurrentContext() ctx: RequestContext, @Query() query: ItemSearchQuery) {
    const today = this.clock.today();
    const customer = query.customerCode ? await this.masterData.findCustomer(ctx.tenantId, query.customerCode) : null;
    const branchCode = query.branchCode ?? customer?.branchCode ?? ctx.branchCode;
    const found = await this.masterData.searchSellableItems(ctx.tenantId, { q: query.q, itemGroup: query.group || undefined, sellableOnly: query.sellableOnly ?? false, limit: 30 });
    // Purchase-only items (raw materials) are never offered on sales documents.
    const items = found.filter((i) => i.isSellable || !i.isPurchasable);
    const codes = items.map((i) => i.code);
    const on = new Date(`${today}T00:00:00.000Z`);
    const [taxes, prices, warehouses, stock, excluded, sold] = await Promise.all([
      this.masterData.listTaxCodes(ctx.tenantId),
      customer ? this.masterData.listPrices(ctx.tenantId, { priceListCode: customer.priceListCode, itemCodes: codes, onDate: today }) : Promise.resolve([]),
      this.masterData.listWarehouses(ctx.tenantId, branchCode),
      this.stock.listStock(ctx.tenantId, codes),
      this.prisma.salExcludedItem.findMany({
        where: { tenantId: ctx.tenantId, branchCode, itemCode: { in: codes }, removedAt: null, fromDate: { lte: on }, OR: [{ untilDate: null }, { untilDate: { gte: on } }] },
      }),
      customer
        ? this.prisma.salInvoiceLine.findMany({
            where: { tenantId: ctx.tenantId, itemCode: { in: codes }, invoice: { customerCode: customer.code, status: 'RELEASED' } },
            include: { invoice: { select: { docNo: true, docDate: true } } },
            orderBy: { invoice: { docDate: 'desc' } },
          })
        : Promise.resolve([]),
    ]);
    const branchWarehouses = new Set(warehouses.filter((w) => !w.code.includes('DMG')).map((w) => w.code));
    const held = await this.heldStock.held(ctx.tenantId, codes);
    return {
      branchCode,
      priceListCode: customer?.priceListCode ?? null,
      items: items.map((i) => {
        const tax = taxes.find((t) => t.code === (i.salesTaxCode ?? i.purchaseTaxCode));
        const ex = excluded.find((e) => e.itemCode === i.code);
        const last = sold.find((s) => s.itemCode === i.code);
        const onHand = stock.filter((s) => s.itemCode === i.code && branchWarehouses.has(s.warehouseCode)).reduce((sum, s) => sum.add(dec(s.onHand)), dec(0));
        // Held for booked installations (phase 5): what the salesperson sees is what is left.
        const heldQty = [...branchWarehouses].reduce((sum, w) => sum.add(held(i.code, w)), dec(0));
        const inStock = onHand.sub(heldQty).gt(0) ? onHand.sub(heldQty) : dec(0);
        const blocked = !i.isSellable ? 'NOT_FOR_SALE' : ex ? 'EXCLUDED' : null;
        const price = prices.find((p) => p.itemCode === i.code);
        return {
          code: i.code, name: i.name, group: i.itemGroup, uomCode: i.salesUomCode, type: i.type, isBuyToOrder: i.isBuyToOrder,
          pictureUrl: i.pictureId ? `/attachments/${i.pictureId}/download` : null,
          taxCode: tax?.code ?? '', taxName: tax?.name ?? '', taxRate: tax?.rate ?? '0.0000',
          listPrice: blocked || !price ? null : toPrice(price.unitPrice),
          lastSold: blocked || !last ? null : { price: toPrice(last.unitPrice), date: iso(last.invoice.docDate), docNo: last.invoice.docNo },
          inStock: isCountedStock(i) ? toQty(inStock) : null,
          heldQty: isCountedStock(i) && heldQty.gt(0) ? toQty(heldQty) : null,
          state: blocked ?? (isCountedStock(i) && inStock.lte(0) && !i.isBuyToOrder ? 'OUT_OF_STOCK' : 'ACTIVE'),
          reason: blocked === 'EXCLUDED' ? ex!.reason : null,
        };
      }),
      groups: [...new Set(found.map((i) => i.itemGroup))].sort(),
    };
  }

  /**
   * Packages for the order form's Add package (phase 5): those running on the order date, their price spread over
   * their items, and their gifts. `problem` says why one cannot be added (an item without a list price).
   */
  @Get('packages')
  async packages(@CurrentContext() ctx: RequestContext, @Query() query: PackageQuery) {
    const date = query.date ?? this.clock.today();
    const [packages, running, fairs] = await Promise.all([this.masterData.listRunningPackages(ctx.tenantId, date), this.masterData.listRunningGiftEvents(ctx.tenantId, date), this.masterData.listOpenFairs(ctx.tenantId, date)]);
    // Events given with each package set (8 Dec 2026): running ones, and fairs still open for orders until their valid date.
    const events = [...running.filter((e) => e.giftBy === 'PACKAGE'), ...fairs.filter((f) => !running.some((e) => e.code === f.code))];
    const codes = [...new Set([...packages.flatMap((p) => [...p.items, ...p.gifts].map((l) => l.itemCode)), ...events.flatMap((e) => e.gifts.map((g) => g.itemCode))])];
    const [items, taxes, prices] = await Promise.all([
      codes.length ? this.masterData.findItems(ctx.tenantId, codes) : Promise.resolve([]),
      this.masterData.listTaxCodes(ctx.tenantId),
      Promise.all([...new Set(packages.map((p) => p.priceListCode))].map(async (priceListCode) => ({
        priceListCode, rows: await this.masterData.listPrices(ctx.tenantId, { priceListCode, itemCodes: codes, onDate: date }),
      }))),
    ]);
    const name = (code: string) => items.find((i) => i.code === code)?.name ?? code;
    // Which orders each event is for (8 Dec 2026): with a Fair sales type, a Fair event gives only on a Fair order sold
    // at it; an event for other orders only on the others; one for all orders on every order. Without one, every order.
    const fairTypes = (await this.prisma.salSalesType.count({ where: { tenantId: ctx.tenantId, asksFair: true } })) > 0;
    // The category tabs in Core's order (28 Dec 2026), only those a running package has.
    const order = await this.masterData.listPackageCategoryOrder(ctx.tenantId);
    const used = new Set(packages.map((p) => p.category).filter((c): c is string => !!c));
    const categories = [...order.filter((c) => used.has(c)), ...[...used].filter((c) => !order.includes(c)).sort((a, b) => a.localeCompare(b))];
    return {
      date,
      fairTypes,
      eventsFairOnly: fairTypes,
      categories,
      items: packages.map((p) => {
        const rows = prices.find((x) => x.priceListCode === p.priceListCode)?.rows ?? [];
        const spread = spreadPrice(dec(p.packagePrice), p.items.map((i) => {
          const price = rows.find((r) => r.itemCode === i.itemCode && r.uomCode === i.uomCode);
          return { itemCode: i.itemCode, qty: dec(i.qty), uomCode: i.uomCode, listPrice: price ? dec(price.unitPrice) : null };
        }));
        const tax = taxes.find((t) => t.code === p.salesTaxCode);
        return {
          code: p.code, name: p.name, uomCode: p.uomCode, price: p.packagePrice, giftRule: p.giftRule, giftChoose: p.giftChoose,
          category: p.category, terms: p.terms, pictureUrl: p.pictureId ? `/attachments/${p.pictureId}/download` : null,
          taxCode: p.salesTaxCode, taxName: tax?.name ?? p.salesTaxCode, taxRate: tax?.rate ?? '0.0000',
          normalValue: spread.missing.length ? null : toMoney(spread.normalValue),
          saves: spread.missing.length ? null : toMoney(spread.saves),
          runsUntil: p.endedOn ?? p.runsUntil,
          items: p.items.map((i, n) => ({
            itemCode: i.itemCode, itemName: name(i.itemCode), qty: toQty(dec(i.qty)), uomCode: i.uomCode,
            unitPrice: spread.missing.length ? null : spread.lines[n]!.unitPrice.toFixed(4),
          })),
          gifts: p.gifts.map((g) => ({ itemCode: g.itemCode, itemName: name(g.itemCode), qty: toQty(dec(g.qty)), uomCode: g.uomCode })),
          /** Gift events running on the date that give their gifts with this package too (7 Dec 2026). */
          events: eventsFor(p.code, events).map((e) => ({
            code: e.code, name: e.name, runsUntil: e.runsUntil, appliesTo: e.appliesTo, isFair: e.appliesTo === 'FAIR',
            gifts: e.gifts.map((g) => ({ itemCode: g.itemCode, itemName: name(g.itemCode), qty: toQty(dec(g.qty)), uomCode: g.uomCode })),
          })),
          problem: spread.missing.length ? `No list price on ${p.priceListCode} for ${spread.missing.join(', ')}` : null,
        };
      }),
    };
  }

  @Get('agents')
  async agents(@CurrentContext() ctx: RequestContext) {
    const users = await this.masterData.listUsers(ctx.tenantId);
    return { items: users.filter((u) => u.isActive && u.roles.includes(SAL_ROLE.AGENT)).map((u) => ({ code: u.code, name: u.name, branchCodes: u.branchCodes })) };
  }

  /** Core's active salesman groups (3 Dec 2026), for the order list's filter. */
  @Get('salesman-groups')
  async salesGroups(@CurrentContext() ctx: RequestContext) {
    return { items: await this.masterData.listSalesGroups(ctx.tenantId) };
  }

  /** Enquiry types with the extra details they ask for, and sources (S31). */
  @Get('enquiry-types')
  async enquiryTypes(@CurrentContext() ctx: RequestContext) {
    const [types, sources] = await Promise.all([
      this.prisma.salEnquiryType.findMany({ where: { tenantId: ctx.tenantId, isActive: true }, orderBy: { sortOrder: 'asc' } }),
      this.prisma.salEnquirySource.findMany({ where: { tenantId: ctx.tenantId, isActive: true }, orderBy: { sortOrder: 'asc' } }),
    ]);
    return {
      types: types.map((t) => ({ code: t.code, name: t.name, details: t.details })),
      sources: sources.map((s) => ({ code: s.code, name: s.name })),
    };
  }

  /** Core's areas, for an order's delivery area (field sales order form, 1 Dec 2026). */
  @Get('areas')
  async areas(@CurrentContext() ctx: RequestContext) {
    // customerRequired: a new customer must have one (Customer Settings "Customers by area", 4 Dec 2026).
    const [items, customerRequired] = await Promise.all([this.masterData.listAreas(ctx.tenantId), this.masterData.customerAreaRequired(ctx.tenantId)]);
    return { items, customerRequired };
  }

  /**
   * A postcode's state, area and place names from Core's postcode list (7 Dec 2026), for a new customer's address and
   * an order's delivery address; { found: false } when the list does not have it. `required`: new customers need one.
   */
  @Get('postcode/:postcode')
  async postcode(@CurrentContext() ctx: RequestContext, @Param('postcode') postcode: string) {
    const [found, required] = await Promise.all([this.masterData.findPostcode(ctx.tenantId, postcode), this.masterData.customerPostcodeRequired(ctx.tenantId)]);
    return found ? { found: true, required, ...found } : { found: false, required };
  }

  /** Who an email of a template and branch would come from (3 Dec 2026), to say it before sending. */
  @Get('email-sender')
  async emailSender(@CurrentContext() ctx: RequestContext, @Query() query: EmailSenderQuery) {
    return this.senders.resolve(this.prisma, ctx.tenantId, `SALES_${query.template}`, query.branch ?? ctx.branchCode);
  }

  /** The active areas that have a short code (3 Dec 2026), for limiting vouchers and cash rebates by area. */
  @Get('area-codes')
  async areaCodes(@CurrentContext() ctx: RequestContext) {
    const active = new Set(await this.masterData.listAreas(ctx.tenantId));
    return { items: (await this.masterData.listAreaCodes(ctx.tenantId)).filter((a): a is { name: string; code: string } => Boolean(a.code) && active.has(a.name)).sort((a, b) => a.code.localeCompare(b.code)) };
  }

  /** The company's active Sales Types (1 Dec 2026); empty when it keeps none, and then no type is asked. */
  @Get('sales-types')
  async salesTypes(@CurrentContext() ctx: RequestContext) {
    const rows = await this.prisma.salSalesType.findMany({ where: { tenantId: ctx.tenantId, isActive: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] });
    return { items: rows.map((t) => ({ code: t.code, name: t.name, color: t.color, asksFair: t.asksFair })) };
  }

  /** Core's active technician groups (7 Dec 2026), for an installation order's "who installs". Empty: none asked. */
  @Get('technician-groups')
  async technicianGroups(@CurrentContext() ctx: RequestContext) {
    return { items: (await this.masterData.listTechnicianGroups(ctx.tenantId)).filter((g) => g.isActive).map((g) => ({ code: g.name, description: g.description, kind: g.kind || 'INSTALLATION' })) };
  }

  /**
   * The fairs an order dated `date` (default today) can pick (7 Dec 2026): FAIR gift events from their first day to
   * their valid date, shown as "STADIUM BUKIT JALIL · 3 – 6 Dec 2026", with their gifts.
   */
  @Get('fairs')
  async fairs(@CurrentContext() ctx: RequestContext, @Query('date') date?: string) {
    const on = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : this.clock.today();
    const fairs = await this.masterData.listOpenFairs(ctx.tenantId, on);
    return {
      items: fairs.map((f) => ({
        code: f.code, name: f.name, runsFrom: f.runsFrom, runsUntil: f.runsUntil, validUntil: f.validUntil,
        label: fairLabel(f), allPackages: f.allPackages, packageCodes: f.packageCodes, gifts: f.gifts,
      })),
    };
  }

  /**
   * Gifts given once on the order amount (8 Dec 2026), running on the order date: the amount, what counts, which orders
   * and the gifts. The order itself works them out on save; this is for showing them while the order is keyed.
   */
  @Get('amount-gifts')
  async amountGifts(@CurrentContext() ctx: RequestContext, @Query() query: PackageQuery) {
    const date = query.date ?? this.clock.today();
    const events = (await this.masterData.listRunningGiftEvents(ctx.tenantId, date)).filter((e) => e.giftBy === 'ORDER_AMOUNT' && e.minAmount);
    const codes = [...new Set(events.flatMap((e) => e.gifts.map((g) => g.itemCode)))];
    const items = codes.length ? await this.masterData.findItems(ctx.tenantId, codes) : [];
    const fairTypes = (await this.prisma.salSalesType.count({ where: { tenantId: ctx.tenantId, asksFair: true } })) > 0;
    return {
      date,
      fairTypes,
      items: events
        .sort((a, b) => dec(a.minAmount!).cmp(dec(b.minAmount!)) || a.code.localeCompare(b.code))
        .map((e) => ({
          code: e.code, name: e.name, runsUntil: e.runsUntil, minAmount: e.minAmount, amountBasis: e.amountBasis, appliesTo: e.appliesTo,
          allPackages: e.allPackages, packageCodes: e.packageCodes,
          gifts: e.gifts.map((g) => ({ itemCode: g.itemCode, itemName: items.find((i) => i.code === g.itemCode)?.name ?? g.itemCode, qty: toQty(dec(g.qty)), uomCode: g.uomCode })),
        })),
    };
  }

  @Get('branches')
  async branches(@CurrentContext() ctx: RequestContext) {
    return { items: (await this.masterData.listBranches(ctx.tenantId)).filter((b) => b.isActive).map((b) => ({ code: b.code, name: b.name })) };
  }

  /** The customer card on documents: what Master Data says, plus what they owe (from Sales and the Finance stub). */
  @Get('customer-card')
  async customerCard(@CurrentContext() ctx: RequestContext, @Query() query: SearchQuery) {
    const c = query.q ? await this.masterData.findCustomer(ctx.tenantId, query.q) : null;
    if (!c) return null;
    const [priceLists, users] = await Promise.all([this.masterData.listPriceLists(ctx.tenantId), this.masterData.listUsers(ctx.tenantId)]);
    return {
      code: c.code, name: c.name, status: c.status, category: c.category, area: c.area, creditTermDays: c.creditTermDays,
      creditLimit: c.creditLimit ? toMoney(c.creditLimit) : null, overdueLimit: c.overdueLimit ? toMoney(c.overdueLimit) : null,
      priceList: priceLists.find((p) => p.code === c.priceListCode)?.name ?? c.priceListCode,
      defaultAgent: users.find((u) => u.code === c.defaultAgentCode)?.name ?? null,
    };
  }
}
