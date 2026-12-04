import { Module, OnModuleInit } from '@nestjs/common';
import { PurchaseMailKindsProvider } from './shared/purchase-mail-kinds.provider';
import { SALES_DEMAND_PORT } from '../integration/integration.ports';
import { PermissionCatalogue } from '../platform/context/permission-catalogue';
import { ScopeRegistry } from '../platform/scope/scope.registry';
import { PURCHASE_SCOPE_RULES } from './purchase.scope';
import { PurchaseApprovalsController } from './approvals/approvals.controller';
import { ApprovalsInboxService } from './approvals/approvals-inbox.service';
import { CashPurchasesController } from './cash-purchases/cash-purchases.controller';
import { CashPurchasesQuery } from './cash-purchases/cash-purchases.query';
import { CashPurchasesService } from './cash-purchases/cash-purchases.service';
import { CancelOrdersController } from './cancel-orders/cancel-orders.controller';
import { CancelOrdersQuery } from './cancel-orders/cancel-orders.query';
import { CancelOrdersService } from './cancel-orders/cancel-orders.service';
import { DashboardController } from './dashboard/dashboard.controller';
import { DashboardService } from './dashboard/dashboard.service';
import { PurchaseIndicators } from './dashboard/purchase.indicators';
import { DebitNotesController } from './debit-notes/debit-notes.controller';
import { DebitNotesQuery } from './debit-notes/debit-notes.query';
import { DebitNotesService } from './debit-notes/debit-notes.service';
import { DemandController } from './demand/demand.controller';
import { DemandService } from './demand/demand.service';
import { InvoiceApprovalService } from './invoices/invoice-approval.service';
import { InvoicesController } from './invoices/invoices.controller';
import { InvoicesQuery } from './invoices/invoices.query';
import { InvoicesService } from './invoices/invoices.service';
import { LookupsController } from './lookups/lookups.controller';
import { OrdersController } from './orders/orders.controller';
import { OrdersQuery } from './orders/orders.query';
import { OrdersService } from './orders/orders.service';
import { PURCHASE_PERMISSION_CATALOGUE } from './purchase.permissions';
import { ReceiptsController } from './receipts/receipts.controller';
import { ReceiptsQuery } from './receipts/receipts.query';
import { ReceiptsService } from './receipts/receipts.service';
import { ReturnsController } from './returns/returns.controller';
import { ReturnsQuery } from './returns/returns.query';
import { ReturnsService } from './returns/returns.service';
import { RequestsController } from './requests/requests.controller';
import { RequestsQuery } from './requests/requests.query';
import { RequestsService } from './requests/requests.service';
import { RfqsController } from './rfqs/rfqs.controller';
import { RfqsQuery } from './rfqs/rfqs.query';
import { RfqsService } from './rfqs/rfqs.service';
import { BuyToOrderListener } from './sales-link/buy-to-order.listener';
import { PurchaseSalesDemandAdapter } from './sales-link/sales-demand.adapter';
import { SalesDemandListener } from './sales-link/sales-demand.listener';
import { LinkedDocsService } from './shared/linked-docs.service';
import { PurchaseMailService } from './shared/purchase-mail.service';
import { PurchaseSettingsService } from './shared/purchase-settings.service';

/**
 * The Purchase module. Reads shared data only through MasterDataPort and the integration ports, writes only
 * pur_ tables, and tells other modules about changes through the outbox. Never imports from sales/.
 */
import { OrderFlowQuery } from './orders/order-flow.query';
import { SettingsController } from './settings/settings.controller';
import { SettingsService } from './settings/settings.service';
import { PurchaseUsageProvider } from './usage/purchase-usage.provider';

@Module({
  controllers: [DashboardController, PurchaseApprovalsController, OrdersController, LookupsController, DemandController, RequestsController, RfqsController, ReceiptsController, InvoicesController, CancelOrdersController, ReturnsController, DebitNotesController, CashPurchasesController, SettingsController],
  providers: [
    DemandService,
    DashboardService,
    PurchaseIndicators,
    PurchaseSettingsService,
    PurchaseMailService,
    LinkedDocsService,
    OrdersQuery,
    OrdersService,
    InvoiceApprovalService,
    ApprovalsInboxService,
    RequestsQuery,
    RequestsService,
    RfqsQuery,
    RfqsService,
    ReceiptsQuery,
    ReceiptsService,
    InvoicesQuery,
    InvoicesService,
    CancelOrdersQuery,
    CancelOrdersService,
    ReturnsQuery,
    ReturnsService,
    DebitNotesQuery,
    DebitNotesService,
    CashPurchasesQuery,
    CashPurchasesService,
    OrderFlowQuery,
    SettingsService,
    BuyToOrderListener,
    SalesDemandListener,
    // Tells Core where an item, supplier, unit, tax code or warehouse is used. Read only.
    PurchaseUsageProvider,
    PurchaseMailKindsProvider,
    // Open sales-order demand comes from Purchase's own copy, kept from Sales events.
    { provide: SALES_DEMAND_PORT, useClass: PurchaseSalesDemandAdapter },
  ],
})
export class PurchaseModule implements OnModuleInit {
  constructor(
    private readonly permissions: PermissionCatalogue,
    private readonly scopes: ScopeRegistry,
  ) {}

  onModuleInit(): void {
    this.permissions.register(PURCHASE_PERMISSION_CATALOGUE);
    this.scopes.register(PURCHASE_SCOPE_RULES);
  }
}
