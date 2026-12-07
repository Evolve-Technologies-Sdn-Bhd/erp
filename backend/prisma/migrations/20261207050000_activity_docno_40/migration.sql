-- Package and gift event codes are up to 40 characters (7 Dec 2026), and the activity log keeps them as docNo.
ALTER TABLE `sys_activity` MODIFY `docNo` VARCHAR(40) NULL;
