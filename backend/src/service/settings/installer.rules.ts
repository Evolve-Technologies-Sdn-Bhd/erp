/**
 * Installer codes (7 Dec 2026): an installer signs in to the phone app with their own code (their ERP account's user
 * code) and password. The code is set once and never changes; an email goes with it, where the account's sign-in
 * emails go. Pure.
 */
import type { FieldError } from '../../platform/http/errors';

export const INSTALLER_CODE = /^[A-Z0-9][A-Z0-9_-]{0,19}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The code and email a person keeps after a save: left out keeps them, empty clears an email. */
export function installerFields(
  sent: { installerCode?: string | null; email?: string | null },
  before: { installerCode: string | null; email: string | null } | null,
): { installerCode: string | null; email: string | null; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const typed = sent.installerCode === undefined ? (before?.installerCode ?? null) : sent.installerCode?.trim().toUpperCase() || null;
  const email = sent.email === undefined ? (before?.email ?? null) : sent.email?.trim().toLowerCase() || null;
  if (before?.installerCode && typed !== before.installerCode) errors.push({ field: 'installerCode', message: `The installer code ${before.installerCode} is their sign-in and never changes.` });
  else if (typed && !INSTALLER_CODE.test(typed)) errors.push({ field: 'installerCode', message: 'Use capitals, digits, dashes or underscores, like INS001 (up to 20).' });
  if (typed && !email) errors.push({ field: 'email', message: 'Type their email: sign-in and password emails go there.' });
  else if (email && !EMAIL.test(email)) errors.push({ field: 'email', message: 'Type a valid email address.' });
  return { installerCode: before?.installerCode ?? typed, email, errors };
}
