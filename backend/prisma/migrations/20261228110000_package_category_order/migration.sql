-- Package categories in the company's own order (28 Dec 2026): the tabs when picking a package, lowest first, then by
-- name. Existing categories start at 0, so they keep their name order until one is given a number.
ALTER TABLE `mdm_package_category` ADD COLUMN `sortOrder` INTEGER NOT NULL DEFAULT 0;
