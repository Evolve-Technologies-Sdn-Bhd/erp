-- Client feedback (3 Dec 2026): item groups lose the code prefix; areas get a short code for document numbers;
-- salesman groups as a reference list, kept on the sales agent's user, the sales order and its job.
ALTER TABLE `mdm_item_group` DROP COLUMN `codePrefix`;

ALTER TABLE `mdm_area` ADD COLUMN `code` VARCHAR(6) NULL;
CREATE UNIQUE INDEX `mdm_area_tenantId_code_key` ON `mdm_area`(`tenantId`, `code`);

CREATE TABLE `mdm_sales_group` (
    `id` CHAR(36) NOT NULL,
    `tenantId` CHAR(36) NOT NULL,
    `name` VARCHAR(50) NOT NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdBy` VARCHAR(20) NULL,
    `updatedBy` VARCHAR(20) NULL,

    UNIQUE INDEX `mdm_sales_group_tenantId_name_key`(`tenantId`, `name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `sys_user` ADD COLUMN `salesGroup` VARCHAR(50) NULL;
ALTER TABLE `sal_sales_order` ADD COLUMN `salesGroup` VARCHAR(50) NULL;
ALTER TABLE `svc_job` ADD COLUMN `salesGroup` VARCHAR(50) NULL;
