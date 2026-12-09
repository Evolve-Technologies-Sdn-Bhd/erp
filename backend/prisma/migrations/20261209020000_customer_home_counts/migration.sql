-- Core home: its customer counts come from one index (9 Dec 2026). Replaces (tenantId, status), which it starts with.
CREATE INDEX `mdm_customer_home_idx` ON `mdm_customer`(`tenantId`, `status`, `isCash`, `toComplete`, `branchCode`, `visibleToAllBranches`, `pendingAgentCode`, `defaultAgentCode`, `tin`, `idNumber`);
DROP INDEX `mdm_customer_tenantId_status_idx` ON `mdm_customer`;
