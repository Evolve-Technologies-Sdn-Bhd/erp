-- AlterTable
ALTER TABLE `sal_setting` ADD COLUMN `fieldOrderForm` BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE `sal_sales_order` ADD COLUMN `installDate2` DATE NULL,
    ADD COLUMN `deliveryArea` VARCHAR(50) NULL,
    ADD COLUMN `salesTypeCode` VARCHAR(20) NULL;

-- AlterTable
ALTER TABLE `svc_job` ADD COLUMN `preferredDate2` DATE NULL,
    ADD COLUMN `deliveryArea` VARCHAR(50) NULL;

-- CreateTable
CREATE TABLE `sal_sales_type` (
    `id` CHAR(36) NOT NULL,
    `tenantId` CHAR(36) NOT NULL,
    `code` VARCHAR(20) NOT NULL,
    `name` VARCHAR(60) NOT NULL,
    `color` VARCHAR(12) NOT NULL,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `sortOrder` INTEGER NOT NULL DEFAULT 0,
    `version` INTEGER NOT NULL DEFAULT 1,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `createdBy` VARCHAR(20) NULL,
    `updatedBy` VARCHAR(20) NULL,

    INDEX `sal_sales_type_tenantId_sortOrder_idx`(`tenantId`, `sortOrder`),
    UNIQUE INDEX `sal_sales_type_tenantId_code_key`(`tenantId`, `code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
