-- Document numbers per area (3 Dec 2026): a format with {AREA} keeps one running number per area.
CREATE TABLE `sys_number_counter` (
    `id` CHAR(36) NOT NULL,
    `tenantId` CHAR(36) NOT NULL,
    `docType` VARCHAR(20) NOT NULL,
    `scopeKey` VARCHAR(20) NOT NULL,
    `nextValue` INTEGER NOT NULL DEFAULT 1,
    `periodKey` VARCHAR(10) NULL,

    UNIQUE INDEX `sys_number_counter_tenantId_docType_scopeKey_key`(`tenantId`, `docType`, `scopeKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
