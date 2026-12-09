-- The audit trail and the Core home list the newest activity first; without this index a large table is sorted on every visit.
CREATE INDEX `sys_activity_tenantId_createdAt_idx` ON `sys_activity`(`tenantId`, `createdAt`);

-- Orders made here, by date (reports and the Sales home skip the old system's orders).
CREATE INDEX `sal_sales_order_tenantId_isMigrated_docDate_idx` ON `sal_sales_order`(`tenantId`, `isMigrated`, `docDate`);

-- The few cancelled lines, for what is left to pay.
CREATE INDEX `sal_sales_order_line_tenantId_cancelledQty_idx` ON `sal_sales_order_line`(`tenantId`, `cancelledQty`);

-- Receipts verified in a month.
CREATE INDEX `sal_receipt_tenantId_status_verifiedAt_idx` ON `sal_receipt`(`tenantId`, `status`, `verifiedAt`);
