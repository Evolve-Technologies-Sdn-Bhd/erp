-- Installer codes (7 Dec 2026): an installer signs in to the phone app with their own account; Service keeps the code
-- and the email it was made with.
ALTER TABLE `svc_person`
  ADD COLUMN `installerCode` VARCHAR(20) NULL,
  ADD COLUMN `email` VARCHAR(150) NULL;

CREATE UNIQUE INDEX `svc_person_tenantId_installerCode_key` ON `svc_person`(`tenantId`, `installerCode`);
