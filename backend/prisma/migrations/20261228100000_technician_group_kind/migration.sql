-- Technician groups by the order's option (28 Dec 2026): INSTALLATION, DELIVERY or COLLECT (cash and carry). The
-- groups made so far are all installation groups.
ALTER TABLE `mdm_technician_group` ADD COLUMN `kind` VARCHAR(20) NOT NULL DEFAULT 'INSTALLATION';
