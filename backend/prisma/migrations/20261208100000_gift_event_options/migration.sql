-- Gift events, made flexible (8 Dec 2026): per set of a package, or once when the order reaches an amount; and which
-- orders they are for (Fair orders, other orders, all orders). Existing events stay Fair events given per package.
ALTER TABLE `mdm_gift_event`
  ADD COLUMN `giftBy` VARCHAR(20) NOT NULL DEFAULT 'PACKAGE',
  ADD COLUMN `minAmount` DECIMAL(18, 2) NULL,
  ADD COLUMN `amountBasis` VARCHAR(20) NULL,
  ADD COLUMN `appliesTo` VARCHAR(10) NOT NULL DEFAULT 'FAIR';

-- The order-amount gifts the customer did not take, with why.
ALTER TABLE `sal_sales_order` ADD COLUMN `declinedEvents` TEXT NULL;
