-- Voucher limits and cash rebates (3 Dec 2026, the client's answers): vouchers may be limited by area, branch and
-- package; cash rebates share the list; a voucher for a package may be used once per set, so a number may repeat.
ALTER TABLE `sal_voucher`
    ADD COLUMN `kind` VARCHAR(10) NOT NULL DEFAULT 'VOUCHER',
    ADD COLUMN `areaCodes` VARCHAR(200) NULL,
    ADD COLUMN `branchCodes` VARCHAR(500) NULL,
    ADD COLUMN `packageCodes` VARCHAR(1000) NULL;

ALTER TABLE `sal_order_voucher`
    ADD COLUMN `kind` VARCHAR(10) NOT NULL DEFAULT 'VOUCHER',
    ADD COLUMN `packageCode` VARCHAR(30) NULL;
CREATE INDEX `sal_order_voucher_salesOrderId_voucherNo_idx` ON `sal_order_voucher`(`salesOrderId`, `voucherNo`);
DROP INDEX `sal_order_voucher_salesOrderId_voucherNo_key` ON `sal_order_voucher`;
