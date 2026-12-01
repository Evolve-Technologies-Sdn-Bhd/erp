-- The company's bank details and payment wording, printed on invoices (1 Dec 2026).
ALTER TABLE `sys_legal_entity`
  ADD COLUMN `bankName` VARCHAR(80) NULL,
  ADD COLUMN `bankAccountNo` VARCHAR(40) NULL,
  ADD COLUMN `paymentNote` TEXT NULL;
