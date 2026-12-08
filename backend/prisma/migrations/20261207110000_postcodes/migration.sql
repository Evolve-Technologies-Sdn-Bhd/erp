-- Postcodes (7 Dec 2026): a postcode's state and area, so a new customer's postcode fills in both.
CREATE TABLE `mdm_postcode` (
  `id` CHAR(36) NOT NULL,
  `tenantId` CHAR(36) NOT NULL,
  `postcode` VARCHAR(5) NOT NULL,
  `location` VARCHAR(100) NOT NULL,
  `state` VARCHAR(40) NOT NULL,
  `areaName` VARCHAR(50) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  `createdBy` VARCHAR(20) NULL,
  `updatedBy` VARCHAR(20) NULL,
  UNIQUE INDEX `mdm_postcode_tenantId_postcode_location_key`(`tenantId`, `postcode`, `location`),
  INDEX `mdm_postcode_tenantId_areaName_idx`(`tenantId`, `areaName`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- The customer's postcode and state, beside the address text.
ALTER TABLE `mdm_customer`
  ADD COLUMN `postcode` VARCHAR(5) NULL,
  ADD COLUMN `state` VARCHAR(40) NULL;
