-- Gift events (7 Dec 2026): extra gifts on top of a package's own, for an offer period.
CREATE TABLE `mdm_gift_event` (
  `id` CHAR(36) NOT NULL,
  `tenantId` CHAR(36) NOT NULL,
  `code` VARCHAR(40) NOT NULL,
  `name` VARCHAR(100) NOT NULL,
  `runsFrom` DATE NOT NULL,
  `runsUntil` DATE NULL,
  `allPackages` BOOLEAN NOT NULL DEFAULT true,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `version` INTEGER NOT NULL DEFAULT 1,
  `createdBy` VARCHAR(20) NULL,
  `updatedBy` VARCHAR(20) NULL,
  UNIQUE INDEX `mdm_gift_event_tenantId_code_key`(`tenantId`, `code`),
  INDEX `mdm_gift_event_tenantId_runsFrom_idx`(`tenantId`, `runsFrom`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `mdm_gift_event_item` (
  `id` CHAR(36) NOT NULL,
  `tenantId` CHAR(36) NOT NULL,
  `eventCode` VARCHAR(40) NOT NULL,
  `itemCode` VARCHAR(30) NOT NULL,
  `qty` DECIMAL(18, 4) NOT NULL,
  `uomCode` VARCHAR(10) NOT NULL,
  `sortOrder` INTEGER NOT NULL DEFAULT 0,
  INDEX `mdm_gift_event_item_tenantId_eventCode_idx`(`tenantId`, `eventCode`),
  INDEX `mdm_gift_event_item_tenantId_itemCode_idx`(`tenantId`, `itemCode`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `mdm_gift_event_package` (
  `id` CHAR(36) NOT NULL,
  `tenantId` CHAR(36) NOT NULL,
  `eventCode` VARCHAR(40) NOT NULL,
  `packageCode` VARCHAR(40) NOT NULL,
  INDEX `mdm_gift_event_package_tenantId_eventCode_idx`(`tenantId`, `eventCode`),
  INDEX `mdm_gift_event_package_tenantId_packageCode_idx`(`tenantId`, `packageCode`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `sal_sales_order_line`
  ADD COLUMN `giftEventCode` VARCHAR(40) NULL,
  ADD COLUMN `giftEventName` VARCHAR(100) NULL,
  ADD COLUMN `declinedEvents` TEXT NULL;
