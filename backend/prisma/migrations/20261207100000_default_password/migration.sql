-- The default password (7 Dec 2026): an account on it signs in only to pick a password of its own.
ALTER TABLE `sys_user` ADD COLUMN `mustChangePassword` BOOLEAN NOT NULL DEFAULT false;
