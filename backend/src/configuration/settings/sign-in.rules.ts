/** Sign-in settings (A14, CONFIG_SEED_DATA.md → Sign-in settings). Each is one sys_setting row: sign_in.<name>. */
export interface SignInSettings {
  /** SRS FR-SEC-060, SDD 10.2 */
  passwordMinLength: number;
  refuseCommonPasswords: boolean;
  /** A password needs an upper case letter, a lower case letter and a digit (a client, 7 Dec 2026). */
  passwordMixedCase: boolean;
  /** Empty = never ask to change (SDD 10.2: no forced rotation). */
  passwordMaxAgeDays: number | null;
  /** SRS FR-SEC-062: wrong passwords in a row lock the account. */
  lockoutAttempts: number;
  lockoutMinutes: number;
  /** Count failures per network address too (A14 "Count per"); off = per account only, for a shared office address. */
  lockoutPerAddress: boolean;
  /**
   * Failures from one network address that lock it (4 Dec 2026). Higher than the account's own limit: an office shares
   * one address, so a few people mistyping must not lock everyone out, while someone trying many accounts still is.
   */
  lockoutAddressAttempts: number;
  /** SRS FR-SEC-065 */
  idleMinutes: number;
  /** How long a device stays signed in (rotating refresh token). */
  refreshDays: number;
  accessMinutes: number;
  /** Reset and set-password links (FR-SEC-063). */
  linkMinutes: number;
  /** Roles whose holders must use two-factor (FR-SEC-061, choice 9). */
  twoFactorRoles: string[];
  /** Email a set-password link to a new user (FR-SEC-064, choice 10). */
  emailSetPasswordLink: boolean;
}

export const SIGN_IN_DEFAULTS: Readonly<SignInSettings> = {
  passwordMinLength: 10,
  refuseCommonPasswords: true,
  passwordMixedCase: false,
  passwordMaxAgeDays: null,
  lockoutAttempts: 5,
  lockoutMinutes: 15,
  lockoutPerAddress: true,
  lockoutAddressAttempts: 30,
  idleMinutes: 30,
  refreshDays: 30,
  accessMinutes: 15,
  linkMinutes: 60,
  twoFactorRoles: ['ADMIN', 'MASTER_DATA_ADMIN', 'FINANCE_DIRECTOR', 'FINANCE_MANAGER'],
  emailSetPasswordLink: true,
};

export const SIGN_IN_PREFIX = 'sign_in.';

/**
 * The company's default password (a client, 7 Dec 2026), kept as an argon2id hash in its own sys_setting row, never
 * sent back. Set, a new user starts on it and an administrator can put a user back on it; either way the user signs in
 * once with it and must then pick a password of their own. The default itself is not held to the password rules.
 */
export const DEFAULT_PASSWORD_KEY = `${SIGN_IN_PREFIX}defaultPasswordHash`;

export const signInKey = (name: keyof SignInSettings) => `${SIGN_IN_PREFIX}${name}`;

/** The settings from their rows; a missing or malformed row falls back to its default. */
export function readSignInSettings(rows: { key: string; value: unknown }[]): SignInSettings {
  const stored = new Map(rows.map((r) => [r.key, r.value]));
  const out = { ...SIGN_IN_DEFAULTS, twoFactorRoles: [...SIGN_IN_DEFAULTS.twoFactorRoles] } as SignInSettings;
  for (const name of Object.keys(SIGN_IN_DEFAULTS) as (keyof SignInSettings)[]) {
    const value = stored.get(signInKey(name));
    const fallback = SIGN_IN_DEFAULTS[name];
    const ok =
      value === undefined
        ? false
        : Array.isArray(fallback)
          ? Array.isArray(value) && value.every((v) => typeof v === 'string')
          : fallback === null
            ? value === null || (typeof value === 'number' && Number.isInteger(value) && value > 0)
            : typeof value === typeof fallback;
    if (ok) (out as unknown as Record<string, unknown>)[name] = value;
  }
  return out;
}

/** What the A14 form may set: whole numbers in sensible ranges, and two-factor roles that exist. */
export const SETTING_LIMITS: Record<'passwordMinLength' | 'lockoutAttempts' | 'lockoutAddressAttempts' | 'lockoutMinutes' | 'idleMinutes' | 'refreshDays' | 'linkMinutes', [number, number, string]> = {
  passwordMinLength: [8, 64, 'Shortest password'],
  lockoutAttempts: [3, 20, 'Lock the account after'],
  lockoutAddressAttempts: [5, 500, 'Lock a network address after'],
  lockoutMinutes: [1, 1440, 'Lock for'],
  idleMinutes: [5, 480, 'Sign out after no activity'],
  refreshDays: [1, 90, 'A device stays signed in'],
  linkMinutes: [10, 1440, 'Reset and set-password links last'],
};

/** "Ask to change regularly": never (SDD 10.2) or every so many days. */
export const PASSWORD_AGE_CHOICES = [null, 90, 180, 365] as const;

export function settingsErrors(s: SignInSettings, roleCodes: ReadonlySet<string>): { field: string; message: string }[] {
  const errors: { field: string; message: string }[] = [];
  for (const [field, [min, max, label]] of Object.entries(SETTING_LIMITS)) {
    const value = s[field as keyof typeof SETTING_LIMITS];
    if (!Number.isInteger(value) || value < min || value > max) errors.push({ field, message: `${label}: a whole number from ${min} to ${max}.` });
  }
  if (!(PASSWORD_AGE_CHOICES as readonly (number | null)[]).includes(s.passwordMaxAgeDays)) errors.push({ field: 'passwordMaxAgeDays', message: 'Pick never, 90, 180 or 365 days.' });
  const unknown = s.twoFactorRoles.filter((r) => !roleCodes.has(r));
  if (Number.isInteger(s.lockoutAddressAttempts) && Number.isInteger(s.lockoutAttempts) && s.lockoutAddressAttempts < s.lockoutAttempts) {
    errors.push({ field: 'lockoutAddressAttempts', message: `A network address is shared by everyone in an office: lock it after at least as many wrong passwords as an account (${s.lockoutAttempts}).` });
  }
  if (unknown.length) errors.push({ field: 'twoFactorRoles', message: `${unknown.join(', ')} ${unknown.length === 1 ? 'is not a role' : 'are not roles'}.` });
  return errors;
}

export const SETTING_LABELS: Record<keyof SignInSettings, string> = {
  passwordMinLength: 'Shortest password',
  refuseCommonPasswords: 'Common passwords refused',
  passwordMixedCase: 'Needs upper case, lower case and a digit',
  passwordMaxAgeDays: 'Ask to change every (days)',
  lockoutAttempts: 'Lock after wrong passwords',
  lockoutMinutes: 'Lock for (minutes)',
  lockoutPerAddress: 'Count per network address too',
  lockoutAddressAttempts: 'Lock a network address after wrong passwords',
  idleMinutes: 'Sign out after no activity (minutes)',
  refreshDays: 'A device stays signed in (days)',
  accessMinutes: 'Access token (minutes)',
  linkMinutes: 'Links last (minutes)',
  twoFactorRoles: 'Two-factor required for',
  emailSetPasswordLink: 'Email a set-password link to new users',
};

/** Whether the password is old enough to ask for a new one (never, when the setting is empty). */
export function passwordChangeDue(changedAt: Date | null, createdAt: Date, maxAgeDays: number | null, now: Date): boolean {
  if (maxAgeDays === null) return false;
  return now.getTime() - (changedAt ?? createdAt).getTime() > maxAgeDays * 86_400_000;
}
