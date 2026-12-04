-- Planning Board feedback (3 Dec 2026): morning or afternoon for each preferred installation date, on the order and
-- its job; the day a job was last postponed; the order's date on the job, for sorting the jobs waiting.
ALTER TABLE `sal_sales_order` ADD COLUMN `installPeriod` VARCHAR(10) NULL, ADD COLUMN `installPeriod2` VARCHAR(10) NULL;
ALTER TABLE `svc_job`
    ADD COLUMN `preferredPeriod` VARCHAR(10) NULL,
    ADD COLUMN `preferredPeriod2` VARCHAR(10) NULL,
    ADD COLUMN `postponedOn` DATE NULL,
    ADD COLUMN `salesOrderDate` DATE NULL;
-- Jobs already made take their order's date.
UPDATE `svc_job` j JOIN `sal_sales_order` o ON o.`id` = j.`salesOrderId` SET j.`salesOrderDate` = o.`docDate` WHERE j.`salesOrderDate` IS NULL;
