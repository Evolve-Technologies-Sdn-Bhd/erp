import { Injectable, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { RecordUsageRegistry } from '../../platform/usage/record-usage.registry';
import { ClockService } from '../../platform/clock/clock.service';
import type { ModuleUsage, RecordUsageProvider, RelatedRecord, UsageQuery, UsageReference } from '../../platform/usage/record-usage.types';
import { namesPackage } from '../vouchers/vouchers.rules';
import { salesUsage, type SalesDocRow, type SalesDocType } from './sales-usage.rules';

const DOC = { docNo: true, status: true } as const;
const REVISED = { ...DOC, revision: true } as const;
const DELIVERY = { ...DOC, lines: { select: { qty: true, invoicedQty: true } } } as const;

/**
 * Tells Core which Sales documents use an item, customer, unit, tax code, price list, warehouse or package (CLAUDE.md →
 * Phase 3 · Record-usage check), and Configuration which carry a branch (Phase 4, rule 6). Read only: reads sal_
 * tables and changes nothing. Documents are matched on business codes, which never change.
 */
@Injectable()
export class SalesUsageProvider implements RecordUsageProvider, OnModuleInit {
  readonly module = 'sales';

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: RecordUsageRegistry,
    private readonly clock: ClockService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async usage(q: UsageQuery): Promise<ModuleUsage> {
    const [rows, references, related] = await Promise.all([this.documents(q), this.references(q), this.related(q)]);
    return { ...salesUsage(rows, references), ...(related.length && { related }) };
  }

  /**
   * The sales orders with a line that matches, found from the lines (indexed on item and package code) rather than by
   * checking every order's lines (8 Dec 2026: tens of thousands of orders brought over from an old system).
   */
  private async ordersWithLines(tenantId: string, line: { itemCode?: string; uomCode?: string; taxCode?: string; packageCode?: string }) {
    const ids = [...new Set((await this.prisma.salSalesOrderLine.findMany({ where: { tenantId, ...line }, select: { salesOrderId: true } })).map((l) => l.salesOrderId))];
    return ids.length ? this.prisma.salSalesOrder.findMany({ where: { tenantId, id: { in: ids } }, select: REVISED }) : [];
  }

  private async documents(q: UsageQuery): Promise<SalesDocRow[]> {
    const tenantId = q.tenantId;
    const rows: SalesDocRow[] = [];
    const add = (docType: SalesDocType, found: { docNo: string; status: string; revision?: number }[]) =>
      found.forEach((r) => rows.push({ docType, docNo: r.docNo, status: r.status, revision: r.revision }));
    const addDeliveries = (found: { docNo: string; status: string; lines: SalesDocRow['deliveryLines'] }[]) =>
      found.forEach((r) => rows.push({ docType: 'DELIVERY', docNo: r.docNo, status: r.status, deliveryLines: r.lines }));

    // Items, units and tax codes are on the lines. Enquiry items and delivery lines carry no tax code.
    const line = q.kind === 'ITEM' ? { itemCode: q.code } : q.kind === 'UOM' ? { uomCode: q.code } : q.kind === 'TAX_CODE' ? { taxCode: q.code } : null;
    const itemOrUnit = q.kind === 'ITEM' ? { itemCode: q.code } : q.kind === 'UOM' ? { uomCode: q.code } : null;
    if (line) {
      const some = { lines: { some: line } };
      const [enquiries, quotations, orders, deliveries, invoices, cash, debitNotes, returns, cancels] = await Promise.all([
        itemOrUnit ? this.prisma.salEnquiry.findMany({ where: { tenantId, items: { some: itemOrUnit } }, select: DOC }) : [],
        this.prisma.salQuotation.findMany({ where: { tenantId, ...some }, select: REVISED }),
        this.ordersWithLines(tenantId, line),
        itemOrUnit ? this.prisma.salDelivery.findMany({ where: { tenantId, lines: { some: itemOrUnit } }, select: DELIVERY }) : [],
        this.prisma.salInvoice.findMany({ where: { tenantId, ...some }, select: DOC }),
        this.prisma.salCashSale.findMany({ where: { tenantId, ...some }, select: DOC }),
        this.prisma.salDebitNote.findMany({ where: { tenantId, ...some }, select: DOC }),
        this.prisma.salReturn.findMany({ where: { tenantId, ...some }, select: DOC }),
        this.prisma.salCancelOrder.findMany({ where: { tenantId, ...some }, select: DOC }),
      ]);
      add('ENQUIRY', enquiries);
      add('QUOTATION', quotations);
      add('SALES_ORDER', orders);
      addDeliveries(deliveries);
      add('INVOICE', invoices);
      add('CASH_SALE', cash);
      add('DEBIT_NOTE', debitNotes);
      add('RETURN', returns);
      add('CANCEL_ORDER', cancels);
    }

    if (q.kind === 'CUSTOMER') {
      const customer = { tenantId, customerCode: q.code };
      const [enquiries, quotations, orders, deliveries, invoices, proformas, cash, debitNotes, returns, cancels] = await Promise.all([
        this.prisma.salEnquiry.findMany({ where: customer, select: DOC }),
        this.prisma.salQuotation.findMany({ where: customer, select: REVISED }),
        this.prisma.salSalesOrder.findMany({ where: customer, select: REVISED }),
        this.prisma.salDelivery.findMany({ where: customer, select: DELIVERY }),
        this.prisma.salInvoice.findMany({ where: customer, select: DOC }),
        this.prisma.salProforma.findMany({ where: customer, select: DOC }),
        this.prisma.salCashSale.findMany({ where: customer, select: DOC }),
        this.prisma.salDebitNote.findMany({ where: customer, select: DOC }),
        this.prisma.salReturn.findMany({ where: customer, select: DOC }),
        this.prisma.salCancelOrder.findMany({ where: customer, select: DOC }),
      ]);
      add('ENQUIRY', enquiries);
      add('QUOTATION', quotations);
      add('SALES_ORDER', orders);
      addDeliveries(deliveries);
      add('INVOICE', invoices);
      add('PROFORMA', proformas);
      add('CASH_SALE', cash);
      add('DEBIT_NOTE', debitNotes);
      add('RETURN', returns);
      add('CANCEL_ORDER', cancels);
    }

    if (q.kind === 'PRICE_LIST') {
      const priceList = { tenantId, priceListCode: q.code };
      const [quotations, orders] = await Promise.all([
        this.prisma.salQuotation.findMany({ where: priceList, select: REVISED }),
        this.prisma.salSalesOrder.findMany({ where: priceList, select: REVISED }),
      ]);
      add('QUOTATION', quotations);
      add('SALES_ORDER', orders);
    }

    // Packages are kept on order lines (phase 5); later documents carry the package's items.
    if (q.kind === 'PACKAGE') {
      add('SALES_ORDER', await this.ordersWithLines(tenantId, { packageCode: q.code }));
    }

    if (q.kind === 'WAREHOUSE') {
      const warehouse = { tenantId, warehouseCode: q.code };
      const [orders, deliveries, cash, returns] = await Promise.all([
        this.prisma.salSalesOrder.findMany({ where: warehouse, select: REVISED }),
        this.prisma.salDelivery.findMany({ where: warehouse, select: DELIVERY }),
        this.prisma.salCashSale.findMany({ where: warehouse, select: DOC }),
        this.prisma.salReturn.findMany({ where: warehouse, select: DOC }),
      ]);
      add('SALES_ORDER', orders);
      addDeliveries(deliveries);
      add('CASH_SALE', cash);
      add('RETURN', returns);
    }

    if (q.kind === 'BRANCH') {
      const branch = { tenantId, branchCode: q.code };
      const [enquiries, quotations, orders, deliveries, invoices, proformas, cash, debitNotes, returns, cancels] = await Promise.all([
        this.prisma.salEnquiry.findMany({ where: branch, select: DOC }),
        this.prisma.salQuotation.findMany({ where: branch, select: REVISED }),
        this.prisma.salSalesOrder.findMany({ where: branch, select: REVISED }),
        this.prisma.salDelivery.findMany({ where: branch, select: DELIVERY }),
        this.prisma.salInvoice.findMany({ where: branch, select: DOC }),
        this.prisma.salProforma.findMany({ where: branch, select: DOC }),
        this.prisma.salCashSale.findMany({ where: branch, select: DOC }),
        this.prisma.salDebitNote.findMany({ where: branch, select: DOC }),
        this.prisma.salReturn.findMany({ where: branch, select: DOC }),
        this.prisma.salCancelOrder.findMany({ where: branch, select: DOC }),
      ]);
      add('ENQUIRY', enquiries);
      add('QUOTATION', quotations);
      add('SALES_ORDER', orders);
      addDeliveries(deliveries);
      add('INVOICE', invoices);
      add('PROFORMA', proformas);
      add('CASH_SALE', cash);
      add('DEBIT_NOTE', debitNotes);
      add('RETURN', returns);
      add('CANCEL_ORDER', cancels);
    }
    return rows;
  }

  /**
   * Vouchers and cash rebates that list a package and have not ended (28 Dec 2026), so Core can offer to add a copy of
   * the package to them. Shown only; they never stop a delete.
   */
  private async related(q: UsageQuery): Promise<RelatedRecord[]> {
    if (q.kind !== 'PACKAGE') return [];
    const today = new Date(`${this.clock.today()}T00:00:00.000Z`);
    const rows = await this.prisma.salVoucher.findMany({
      where: { tenantId: q.tenantId, packageCodes: { contains: q.code }, OR: [{ validUntil: null }, { validUntil: { gte: today } }] },
      orderBy: [{ kind: 'desc' }, { voucherNo: 'asc' }],
    });
    return rows
      .filter((v) => namesPackage(v.packageCodes, q.code))
      .map((v) => ({
        module: 'sales', type: v.kind, typeLabel: v.kind === 'REBATE' ? 'Cash rebate' : 'Voucher', code: v.voucherNo, name: v.description,
        statusLabel: v.validFrom > today ? 'Scheduled' : 'Running',
      }));
  }

  /** Settings that point to the record without being documents: the excluded-items list (S32), by item or branch. */
  private async references(q: UsageQuery): Promise<UsageReference[]> {
    if (q.kind !== 'ITEM' && q.kind !== 'BRANCH') return [];
    const where = q.kind === 'ITEM' ? { tenantId: q.tenantId, itemCode: q.code } : { tenantId: q.tenantId, branchCode: q.code };
    const count = await this.prisma.salExcludedItem.count({ where });
    return [{ module: 'sales', label: 'Excluded items', count }];
  }
}
