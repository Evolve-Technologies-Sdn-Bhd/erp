import { CoreCustomerSettingsController, CustomerSettingsService } from './settings/customer-settings.service';
import { Module, type OnModuleInit } from '@nestjs/common';
import { PermissionCatalogue } from '../platform/context/permission-catalogue';
import { CustomerOnboarding } from '../platform/onboarding/customer-onboarding.registry';
import { ScopeRegistry } from '../platform/scope/scope.registry';
import { CORE_SCOPE_RULES } from './core.scope';
import { CORE_PERMISSION_CATALOGUE } from './core.permissions';
import { CoreCustomersController } from './customers/customers.controller';
import { CustomersQuery } from './customers/customers.query';
import { CustomersService } from './customers/customers.service';
import { CoreDashboardController } from './dashboard/dashboard.controller';
import { CoreDashboardQuery } from './dashboard/dashboard.query';
import { CoreItemsController } from './items/items.controller';
import { ItemsQuery } from './items/items.query';
import { ItemsService } from './items/items.service';
import { CoreImportsController } from './imports/imports.controller';
import { ImportsService } from './imports/imports.service';
import { CustomerImporter } from './imports/importers/customer.importer';
import { ItemImporter } from './imports/importers/item.importer';
import { ImportTemplatesService } from './imports/import-templates.service';
import { PackageImporter } from './imports/importers/package.importer';
import { GiftEventImporter } from './imports/importers/gift-event.importer';
import { CorePostcodesController } from './postcodes/postcodes.controller';
import { PostcodesService } from './postcodes/postcodes.service';
import { PriceImporter } from './imports/importers/price.importer';
import { SupplierImporter } from './imports/importers/supplier.importer';
import { CoreLookupsController } from './lookups/lookups.controller';
import { CorePackagesController } from './packages/packages.controller';
import { CoreGiftEventsController } from './gift-events/gift-events.controller';
import { GiftEventsQuery } from './gift-events/gift-events.query';
import { GiftEventsService } from './gift-events/gift-events.service';
import { PackagesQuery } from './packages/packages.query';
import { PackagesService } from './packages/packages.service';
import { PackageCopyService } from './packages/package-copy.service';
import { CorePriceListsController } from './price-lists/price-lists.controller';
import { PriceListsQuery } from './price-lists/price-lists.query';
import { PriceListsService } from './price-lists/price-lists.service';
import { CoreReferenceController } from './reference/reference.controller';
import { ReferenceQuery } from './reference/reference.query';
import { ReferenceService } from './reference/reference.service';
import { CoreRecordsService } from './shared/core-records.service';
import { CorePictures } from './shared/pictures.service';
import { CoreSuppliersController } from './suppliers/suppliers.controller';
import { SuppliersQuery } from './suppliers/suppliers.query';
import { SuppliersService } from './suppliers/suppliers.service';
import { CoreTaxCodesController } from './tax-codes/tax-codes.controller';
import { TaxCodesQuery } from './tax-codes/tax-codes.query';
import { TaxCodesService } from './tax-codes/tax-codes.service';
import { CoreUomsController } from './uoms/uoms.controller';
import { UomsQuery } from './uoms/uoms.query';
import { UomsService } from './uoms/uoms.service';
import { CoreUsageController } from './usage/usage.controller';
import { CoreUsageQuery } from './usage/usage.query';
import { CoreWarehousesController } from './warehouses/warehouses.controller';
import { WarehousesQuery } from './warehouses/warehouses.query';
import { WarehousesService } from './warehouses/warehouses.service';
import { CoreCustomerTransfersController } from './customers/transfers.controller';
import { CustomerTransfersService } from './customers/transfers.service';

/**
 * The Core module (CLAUDE.md → Phase 3): the only writer of the mdm_ tables. Purchase and Sales keep reading them
 * through MasterDataPort. Never imports from purchase/ or sales/, and never reads their tables.
 */
@Module({
  controllers: [CoreDashboardController, CoreUsageController, CoreLookupsController, CoreItemsController, CoreUomsController, CoreCustomersController, CoreCustomerTransfersController, CoreSuppliersController, CorePriceListsController, CorePackagesController, CoreGiftEventsController, CoreTaxCodesController, CoreReferenceController, CoreWarehousesController, CoreImportsController, CoreCustomerSettingsController, CorePostcodesController],
  providers: [CoreDashboardQuery, CoreRecordsService, CorePictures, CoreUsageQuery, ItemsQuery, ItemsService, UomsQuery, UomsService, CustomersQuery, CustomersService, CustomerTransfersService, SuppliersQuery, SuppliersService, PriceListsQuery, PriceListsService, PackagesQuery, PackagesService, PackageCopyService, GiftEventsQuery, GiftEventsService, TaxCodesQuery, TaxCodesService, ReferenceQuery, ReferenceService, WarehousesQuery, WarehousesService, ImportsService, CustomerSettingsService, CustomerImporter, SupplierImporter, ItemImporter, PriceImporter, PackageImporter, GiftEventImporter, ImportTemplatesService, PostcodesService],
})
export class CoreModule implements OnModuleInit {
  constructor(
    private readonly permissions: PermissionCatalogue,
    private readonly scopes: ScopeRegistry,
    private readonly onboarding: CustomerOnboarding,
    private readonly customers: CustomersService,
    private readonly transfers: CustomerTransfersService,
  ) {}

  onModuleInit(): void {
    this.permissions.register(CORE_PERMISSION_CATALOGUE);
    this.scopes.register(CORE_SCOPE_RULES);
    // Phase 5: a salesperson adds a customer from an order; Sales asks, Core writes it.
    this.onboarding.register({
      addFromOrder: (ctx, input) => this.customers.addFromOrder(ctx, input),
      lookalikes: (ctx, typed) => this.transfers.matches(ctx, typed),
      askTransfer: (ctx, input) => this.transfers.request(ctx, input),
      myTransfers: (ctx) => this.transfers.mine(ctx),
    });
  }
}
