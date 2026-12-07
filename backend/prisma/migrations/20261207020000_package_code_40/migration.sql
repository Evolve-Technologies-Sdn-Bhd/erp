-- Package codes up to 40 characters (7 Dec 2026): codes kept from another system are longer than 30.
ALTER TABLE `mdm_package` MODIFY `code` VARCHAR(40) NOT NULL;
ALTER TABLE `mdm_package_item` MODIFY `packageCode` VARCHAR(40) NOT NULL;
ALTER TABLE `mdm_package_gift` MODIFY `packageCode` VARCHAR(40) NOT NULL;
ALTER TABLE `sal_sales_order_line` MODIFY `packageCode` VARCHAR(40) NULL;
ALTER TABLE `sal_order_voucher` MODIFY `packageCode` VARCHAR(40) NULL;
ALTER TABLE `svc_job_item` MODIFY `packageCode` VARCHAR(40) NULL;
