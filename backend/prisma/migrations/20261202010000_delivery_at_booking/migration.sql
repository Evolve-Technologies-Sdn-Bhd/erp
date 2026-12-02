-- Sales Flow: the installation's delivery order is made when the installer is booked (2 Dec 2026).
ALTER TABLE `sal_setting` ADD COLUMN `deliveryAtBooking` BOOLEAN NOT NULL DEFAULT false;
