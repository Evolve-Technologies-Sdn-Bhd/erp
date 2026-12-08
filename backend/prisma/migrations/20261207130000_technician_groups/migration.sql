-- Technician groups (7 Dec 2026): Core's list, the group an installation order picks, the group of Service's people
-- and of the job.
CREATE TABLE `mdm_technician_group` (
  `id` CHAR(36) NOT NULL,
  `tenantId` CHAR(36) NOT NULL,
  `name` VARCHAR(50) NOT NULL,
  `description` VARCHAR(200) NULL,
  `isActive` BOOLEAN NOT NULL DEFAULT true,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  `version` INTEGER NOT NULL DEFAULT 1,
  `createdBy` VARCHAR(20) NULL,
  `updatedBy` VARCHAR(20) NULL,
  UNIQUE INDEX `mdm_technician_group_tenantId_name_key`(`tenantId`, `name`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `sal_sales_order`
  ADD COLUMN `technicianGroup` VARCHAR(50) NULL,
  ADD COLUMN `technicianGroupText` VARCHAR(200) NULL;

ALTER TABLE `svc_person` ADD COLUMN `technicianGroup` VARCHAR(50) NULL;
ALTER TABLE `svc_job` ADD COLUMN `technicianGroup` VARCHAR(50) NULL;
