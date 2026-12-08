-- Fairs (7 Dec 2026): a gift event's valid date (the last day an order can still pick it as its fair), a sales type
-- that asks for the fair, and the fair an order was sold at. Gift events give their gifts only to Fair orders once a
-- sales type asks for a fair.
ALTER TABLE `mdm_gift_event` ADD COLUMN `validUntil` DATE NULL;

ALTER TABLE `sal_sales_type` ADD COLUMN `asksFair` BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE `sal_sales_order`
  ADD COLUMN `fairEventCode` VARCHAR(40) NULL,
  ADD COLUMN `fairEventName` VARCHAR(160) NULL;
