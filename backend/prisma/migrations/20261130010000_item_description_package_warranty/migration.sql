-- AlterTable
ALTER TABLE `mdm_item` ADD COLUMN `description` TEXT NULL;

-- AlterTable
ALTER TABLE `mdm_package_item` ADD COLUMN `warrantyMonths` INTEGER NULL;

-- AlterTable
ALTER TABLE `svc_job_item` ADD COLUMN `packageCode` VARCHAR(30) NULL;
