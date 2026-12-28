import { SalesTypesController, SalesTypesService } from './settings/sales-types.service';
import { SalesMailKindsProvider } from './shared/sales-mail-kinds.provider';
import { SalesAreaService } from './shared/sales-area.service';
import { OrderPayable } from './shared/order-payable.service';
import { Module, type OnModuleInit } from '@nestjs/common';
import { PermissionCatalogue } from '../platform/context/permission-catalogue';
import { ScopeRegistry } from '../platform/scope/scope.registry';
import { AttachmentAccess } from '../platform/attachments/attachment-access.registry';
import { PrismaService } from '../platform/prisma/prisma.service';
import { SAL_ENTITY } from './shared/sales.constants';
import { SALES_SCOPE_RULES } from './sales.scope';
import { SalesApprovalsController } from './approvals/approvals.controller';
import { SalesApprovalsInboxService } from './approvals/approvals-inbox.service';
import { SalesBuyToOrderListener } from './buy-to-order/buy-to-order.listener';
import { SalesInstallBookingListener } from './orders/install-booking.listener';
import { InstallDeliveryListener } from './deliveries/install-delivery.listener';
import { HeldStock } from './shared/held-stock.service';
import { InvoicePayments } from './shared/invoice-payments.service';
import { DeliveredInvoiceListener } from './invoices/delivered-invoice.listener';
import { OrderLapseService } from './orders/lapse.service';
import { SalesDashboardController } from './dashboard/dashboard.controller';
import { SalesDeliveriesController } from './deliveries/deliveries.controller';
import { SalesInvoicesController } from './invoices/invoices.controller';
import { SalesProformasController } from './proformas/proformas.controller';
import { SalesReceiptsController } from './receipts/receipts.controller';
import { ReceiptsQuery } from './receipts/receipts.query';
import { ReceiptsService } from './receipts/receipts.service';
import { SalesCancelOrdersController } from './cancel-orders/cancel-orders.controller';
import { SalesReturnsController } from './returns/returns.controller';
import { SalesDebitNotesController } from './debit-notes/debit-notes.controller';
import { SalesCashSalesController } from './cash-sales/cash-sales.controller';
import { SalesSettingsController } from './settings/settings.controller';
import { SalesPoliciesService } from './settings/policies.service';
import { SalesListsService } from './settings/lists.service';
import { SalesReportsController } from './reports/reports.controller';
import { SalesReportsQuery } from './reports/reports.query';
import { CustomerAgingQuery } from './reports/aging.query';
import { QuotationConversionQuery } from './reports/conversion.query';
import { EInvoiceStatusQuery } from './reports/einvoice.query';
import { PaidOrdersQuery } from './reports/paid-orders.query';
import { OpenOrdersQuery } from './reports/open-orders.query';
import { InvoiceRegisterQuery } from './reports/register.query';
import { ReportFilters } from './reports/report-filters';
import { CashSalesQuery } from './cash-sales/cash-sales.query';
import { CashSalesService } from './cash-sales/cash-sales.service';
import { DebitNotesQuery } from './debit-notes/debit-notes.query';
import { DebitNotesService } from './debit-notes/debit-notes.service';
import { ReturnsQuery } from './returns/returns.query';
import { ReturnsService } from './returns/returns.service';
import { CancelOrdersQuery } from './cancel-orders/cancel-orders.query';
import { CancelOrdersService } from './cancel-orders/cancel-orders.service';
import { ProformasQuery } from './proformas/proformas.query';
import { ProformasService } from './proformas/proformas.service';
import { DepositsService } from './shared/deposits.service';
import { InvoicesQuery } from './invoices/invoices.query';
import { InvoicesService } from './invoices/invoices.service';
import { DeliveriesQuery } from './deliveries/deliveries.query';
import { DeliveriesService } from './deliveries/deliveries.service';
import { SalesEnquiriesController } from './enquiries/enquiries.controller';
import { EnquiriesQuery } from './enquiries/enquiries.query';
import { EnquiriesService } from './enquiries/enquiries.service';
import { SalesDashboardService } from './dashboard/dashboard.service';
import { SalesIndicators } from './dashboard/sales.indicators';
import { SalesLookupsController } from './lookups/lookups.controller';
import { SalesOrdersController } from './orders/orders.controller';
import { SalesOrderFlowQuery } from './orders/order-flow.query';
import { OrdersQuery } from './orders/orders.query';
import { OrdersService } from './orders/orders.service';
import { SalesTargetsController } from './targets/targets.controller';
import { TargetsService } from './targets/targets.service';
import { SalesMonthService } from './dashboard/month.service';
import { SalesVouchersController } from './vouchers/vouchers.controller';
import { VouchersService } from './vouchers/vouchers.service';
import { SalesQuotationsController } from './quotations/quotations.controller';
import { QuotationsQuery } from './quotations/quotations.query';
import { QuotationsService } from './quotations/quotations.service';
import { SALES_PERMISSION_CATALOGUE } from './sales.permissions';
import { SalesUsageProvider } from './usage/sales-usage.provider';
import { SalesProspectLinkListener } from './enquiries/prospect-link.listener';
import { SalesPackageCopyListener } from './vouchers/package-copy.listener';
import { SalesNewCustomersController } from './customers/new-customers.controller';
import { SalesNewCustomersService } from './customers/new-customers.service';
import { SalesCustomersQuery } from './customers/customers.query';
import { CreditService } from './shared/credit.service';
import { SalesDocumentLines } from './shared/document-lines.service';
import { PriceRules } from './shared/price-rules.service';
import { PackageLines } from './shared/package-lines.service';
import { SalesLinkedDocsService } from './shared/linked-docs.service';
import { ReceivablesService } from './shared/receivables.service';
import { SalesMailService } from './shared/sales-mail.service';

/**
 * The Sales module (CLAUDE.md → Phase 2). Never imports from purchase/; shared data comes through
 * MasterDataPort and cross-module effects go out as outbox events.
 */
@Module({
  controllers: [SalesDashboardController, SalesApprovalsController, SalesOrdersController, SalesLookupsController, SalesQuotationsController, SalesEnquiriesController, SalesDeliveriesController, SalesInvoicesController, SalesProformasController, SalesCancelOrdersController, SalesReturnsController, SalesDebitNotesController, SalesCashSalesController, SalesSettingsController, SalesReportsController, SalesNewCustomersController, SalesReceiptsController, SalesVouchersController, SalesTargetsController, SalesTypesController],
  providers: [
    SalesAreaService,
    OrderPayable,
    SalesTypesService,
    SalesNewCustomersService,
    SalesCustomersQuery,
    SalesBuyToOrderListener,
    SalesInstallBookingListener,
    InstallDeliveryListener,
    HeldStock,
    InvoicePayments,
    DeliveredInvoiceListener,
    OrderLapseService,
    SalesDashboardService,
    SalesIndicators,
    SalesApprovalsInboxService,
    ReceivablesService,
    CreditService,
    SalesLinkedDocsService,
    OrdersQuery,
    SalesOrderFlowQuery,
    OrdersService,
    SalesDocumentLines,
    PriceRules,
    VouchersService,
    TargetsService,
    SalesMonthService,
    PackageLines,
    SalesMailService,
    QuotationsQuery,
    QuotationsService,
    EnquiriesQuery,
    EnquiriesService,
    DeliveriesQuery,
    DeliveriesService,
    InvoicesQuery,
    InvoicesService,
    DepositsService,
    ProformasQuery,
    ProformasService,
    ReceiptsQuery,
    ReceiptsService,
    CancelOrdersQuery,
    CancelOrdersService,
    ReturnsQuery,
    ReturnsService,
    DebitNotesQuery,
    DebitNotesService,
    CashSalesQuery,
    CashSalesService,
    SalesPoliciesService,
    SalesListsService,
    SalesReportsQuery,
    ReportFilters,
    OpenOrdersQuery,
    QuotationConversionQuery,
    CustomerAgingQuery,
    InvoiceRegisterQuery,
    EInvoiceStatusQuery,
    PaidOrdersQuery,
    // Tells Core where an item, customer, unit, tax code, price list or warehouse is used. Read only.
    SalesUsageProvider,
    SalesMailKindsProvider,
    // Links an enquiry's prospect to the customer Core creates from it (mdm.customer.created).
    SalesProspectLinkListener,
    SalesPackageCopyListener,
  ],
})
export class SalesModule implements OnModuleInit {
  constructor(
    private readonly permissions: PermissionCatalogue,
    private readonly scopes: ScopeRegistry,
    private readonly files: AttachmentAccess,
    private readonly prisma: PrismaService,
  ) {}

  onModuleInit(): void {
    this.permissions.register(SALES_PERMISSION_CATALOGUE);
    this.scopes.register(SALES_SCOPE_RULES);
    // Files on Sales documents (4 Dec 2026): seen only by who can see the document (branch and agent scope).
    const p = this.prisma;
    const found = (row: Promise<{ id: string } | null>) => row.then(Boolean);
    const one = { select: { id: true } } as const;
    this.files.register(SAL_ENTITY.ORDER, (ctx, id) => found(p.salSalesOrder.findFirst({ where: { tenantId: ctx.tenantId, id }, ...one })));
    this.files.register(SAL_ENTITY.QUOTATION, (ctx, id) => found(p.salQuotation.findFirst({ where: { tenantId: ctx.tenantId, id }, ...one })));
    this.files.register(SAL_ENTITY.DELIVERY, (ctx, id) => found(p.salDelivery.findFirst({ where: { tenantId: ctx.tenantId, id }, ...one })));
    this.files.register(SAL_ENTITY.INVOICE, (ctx, id) => found(p.salInvoice.findFirst({ where: { tenantId: ctx.tenantId, id }, ...one })));
    this.files.register(SAL_ENTITY.PROFORMA, (ctx, id) => found(p.salProforma.findFirst({ where: { tenantId: ctx.tenantId, id }, ...one })));
    this.files.register(SAL_ENTITY.CASH_SALE, (ctx, id) => found(p.salCashSale.findFirst({ where: { tenantId: ctx.tenantId, id }, ...one })));
    this.files.register(SAL_ENTITY.DEBIT_NOTE, (ctx, id) => found(p.salDebitNote.findFirst({ where: { tenantId: ctx.tenantId, id }, ...one })));
    this.files.register(SAL_ENTITY.RETURN, (ctx, id) => found(p.salReturn.findFirst({ where: { tenantId: ctx.tenantId, id }, ...one })));
    this.files.register(SAL_ENTITY.CANCEL_ORDER, (ctx, id) => found(p.salCancelOrder.findFirst({ where: { tenantId: ctx.tenantId, id }, ...one })));
    this.files.register(SAL_ENTITY.RECEIPT, (ctx, id) => found(p.salReceipt.findFirst({ where: { tenantId: ctx.tenantId, id }, ...one })));
  }
}
