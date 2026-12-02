-- Who is told before a unit's warranty ends, per item, and when each unit was told (2 Dec 2026).
ALTER TABLE `mdm_item` ADD COLUMN `warrantyNotifyTo` VARCHAR(60) NULL, ADD COLUMN `warrantyNotifyDays` INTEGER NULL;
ALTER TABLE `svc_warranty` ADD COLUMN `endAlertedAt` DATETIME(3) NULL;
