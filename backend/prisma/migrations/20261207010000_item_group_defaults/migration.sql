-- Item groups carry what a new item of the group starts with (7 Dec 2026): type, bought or sold, taxes, RFID tag.
ALTER TABLE `mdm_item_group`
  ADD COLUMN `defaultType` VARCHAR(20) NULL,
  ADD COLUMN `defaultCanBuy` BOOLEAN NULL,
  ADD COLUMN `defaultPurchaseTax` VARCHAR(20) NULL,
  ADD COLUMN `defaultCanSell` BOOLEAN NULL,
  ADD COLUMN `defaultSalesTax` VARCHAR(20) NULL,
  ADD COLUMN `defaultHasTag` BOOLEAN NULL;
