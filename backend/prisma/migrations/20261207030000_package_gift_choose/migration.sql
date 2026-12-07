-- A package may let the customer choose more than one different gift (7 Dec 2026).
ALTER TABLE `mdm_package` ADD COLUMN `giftChoose` INTEGER NOT NULL DEFAULT 1;
