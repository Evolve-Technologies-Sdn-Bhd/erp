-- The sales order list and its status tab counts, by branch, without reading whole orders.
CREATE INDEX `sal_sales_order_tenantId_revision_branchCode_status_docDate_idx` ON `sal_sales_order`(`tenantId`, `revision`, `branchCode`, `status`, `docDate`);
