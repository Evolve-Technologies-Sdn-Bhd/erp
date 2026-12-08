-- Refresh tokens replaced in the last 30 seconds still count once (a reload pressed again, a weak signal).
ALTER TABLE `sys_session` ADD COLUMN `recentTokenHashes` JSON NULL;
