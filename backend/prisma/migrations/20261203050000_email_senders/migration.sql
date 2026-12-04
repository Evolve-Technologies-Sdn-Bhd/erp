-- Emails come from the company's addresses (3 Dec 2026): the log keeps who each email is from and where replies go.
ALTER TABLE `sys_email_log` ADD COLUMN `fromAddress` VARCHAR(150) NULL, ADD COLUMN `replyTo` VARCHAR(150) NULL;
