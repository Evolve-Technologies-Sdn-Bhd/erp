/**
 * Customer Settings (C18, 30 Nov 2026, a client's customer slides; the user's choices): how a company keeps its
 * customers. Every switch is off by default, so a company that leaves them alone keeps Core as it was. Pure functions;
 * the service reads and saves the one `sys_setting` row.
 */
import { dec, type DecimalInput } from '../../platform/http/decimal';
import type { FieldError } from '../../platform/http/errors';

export const CUSTOMER_SETTINGS_KEY = 'core.customers';

export interface CustomerSettings {
  /** Customer names are kept in capitals (typed any way, saved upper case). */
  namesInCapitals: boolean;
  /** Phones are Malaysian numbers kept as +60…, and a number on file is named as soon as it is typed. */
  malaysianPhones: boolean;
  /** Credit without the overdue limit, the credit-checked choice and the price list: the price list is the company's own. */
  simpleCredit: boolean;
  /** Customers are shown by area; the branch follows the sales agent by itself (who sees the customer keeps working). */
  areaNotBranch: boolean;
  /** Every new customer needs a postcode (7 Dec 2026); with the postcode list it fills in the state and area. */
  postcodeRequired: boolean;
  /** What every new customer starts with (office or salesperson): the credit term in days, and the credit limit. */
  newCreditTermDays: number | null;
  newCreditLimit: string | null;
}

export const STANDARD_SETTINGS: CustomerSettings = {
  namesInCapitals: false,
  malaysianPhones: false,
  simpleCredit: false,
  areaNotBranch: false,
  postcodeRequired: false,
  newCreditTermDays: null,
  newCreditLimit: null,
};

/** The stored row, with anything missing or unreadable at the standard value. */
export function readCustomerSettings(value: unknown): CustomerSettings {
  const v = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const bool = (k: keyof CustomerSettings) => v[k] === true;
  const days = typeof v.newCreditTermDays === 'number' && Number.isInteger(v.newCreditTermDays) && v.newCreditTermDays >= 0 ? v.newCreditTermDays : null;
  const limit = typeof v.newCreditLimit === 'string' && /^\d{1,16}(\.\d{1,2})?$/.test(v.newCreditLimit) ? dec(v.newCreditLimit).toFixed(2) : null;
  return {
    namesInCapitals: bool('namesInCapitals'),
    malaysianPhones: bool('malaysianPhones'),
    simpleCredit: bool('simpleCredit'),
    areaNotBranch: bool('areaNotBranch'),
    postcodeRequired: bool('postcodeRequired'),
    newCreditTermDays: days,
    newCreditLimit: limit,
  };
}

/** The credit term must be one on the list (C12); the limit 0 or more. */
export function customerSettingsErrors(s: CustomerSettings, creditTermDays: number[]): FieldError[] {
  const errors: FieldError[] = [];
  if (s.newCreditTermDays !== null && !creditTermDays.includes(s.newCreditTermDays)) {
    errors.push({ field: 'newCreditTermDays', message: 'Pick a credit term from the list (Setup › Reference Lists › Credit terms).' });
  }
  if (s.newCreditLimit !== null && dec(s.newCreditLimit).lt(0)) errors.push({ field: 'newCreditLimit', message: 'The credit limit cannot be below 0.' });
  return errors;
}

const LABELS: Record<keyof CustomerSettings, string> = {
  namesInCapitals: 'Names in capitals',
  malaysianPhones: 'Malaysian phone numbers',
  simpleCredit: 'Simple credit',
  areaNotBranch: 'Customers by area',
  postcodeRequired: 'New customers need a postcode',
  newCreditTermDays: 'New customers: credit term',
  newCreditLimit: 'New customers: credit limit',
};

const shown = (v: unknown) => (v === true ? 'on' : v === false ? 'off' : v === null ? '(none)' : String(v));

/** "Names in capitals off → on; New customers: credit limit (none) → 10000.00", for the activity line. */
export function customerSettingsChanges(before: CustomerSettings, after: CustomerSettings): string[] {
  return (Object.keys(LABELS) as (keyof CustomerSettings)[]).filter((k) => before[k] !== after[k]).map((k) => `${LABELS[k]} ${shown(before[k])} → ${shown(after[k])}`);
}

// ── What the settings do to a customer before it is saved ──

/** A Malaysian number as +60 and its digits: "012-345 6789", "60123456789" and "+60 12 345 6789" all give "+60123456789". */
export function malaysianPhone(phone: string | null | undefined): string | null {
  const digits = (phone ?? '').replace(/\D/g, '');
  if (!digits) return null;
  const local = digits.startsWith('60') ? digits.slice(2) : digits.startsWith('0') ? digits.slice(1) : digits;
  return `+60${local}`;
}

/** After +60: 8 to 10 digits (landlines and mobiles). */
export function malaysianPhoneError(phone: string | null): string | null {
  if (!phone) return null;
  const local = phone.replace(/^\+60/, '');
  return /^\d{8,10}$/.test(local) ? null : 'Type the phone after +60, 8 to 10 digits, like 12 345 6789.';
}

export interface SettledFields {
  name: string;
  phone: string | null;
  branchCode: string;
  priceListCode: string;
  overdueLimit: string | null;
  creditScope: string | null;
}

/**
 * The customer as the settings keep it. `before` is the saved customer on an update (null on create); `agentBranch` the
 * sales agent's own branch; `ownBranch` the branch of whoever saves; `companyPriceList` the price list the company uses.
 * - capitals: the name in upper case;
 * - Malaysian phones: +60 and the digits;
 * - simple credit: no overdue limit or credit-checked choice on a new customer (an existing one keeps what it had), and
 *   the company's price list when none is given;
 * - by area: the branch is the sales agent's on create and when the agent changes, else the saved one; with no agent,
 *   the branch of whoever saves.
 */
export function settleCustomer<T extends SettledFields>(
  input: T,
  s: CustomerSettings,
  ctx: { before: (SettledFields & { defaultAgentCode: string | null }) | null; agentCode: string | null; agentBranch: string | null; ownBranch: string | null; companyPriceList: string | null },
): T {
  const out = { ...input };
  if (s.namesInCapitals) out.name = input.name.toUpperCase();
  if (s.malaysianPhones) out.phone = malaysianPhone(input.phone);
  if (s.simpleCredit) {
    out.overdueLimit = ctx.before ? ctx.before.overdueLimit : null;
    out.creditScope = ctx.before ? ctx.before.creditScope : null;
    if (!input.priceListCode) out.priceListCode = ctx.before?.priceListCode ?? ctx.companyPriceList ?? '';
  }
  if (s.areaNotBranch) {
    const agentChanged = !ctx.before || ctx.before.defaultAgentCode !== ctx.agentCode;
    out.branchCode = (agentChanged && ctx.agentBranch) || ctx.before?.branchCode || ctx.agentBranch || ctx.ownBranch || input.branchCode;
  }
  return out;
}

/**
 * On a new customer, a credit limit needs core.customer.credit unless it is the company's own default: a default is not
 * the person's choice. The same for the overdue limit and the credit-checked choice, which have no default.
 */
export function newCustomerNeedsCredit(data: { creditLimit: DecimalInput | null; overdueLimit: DecimalInput | null; creditScope: string | null }, s: CustomerSettings): boolean {
  const limit = data.creditLimit === null ? null : dec(data.creditLimit).toFixed(2);
  const ownLimit = limit !== null && limit !== s.newCreditLimit;
  return ownLimit || data.overdueLimit !== null || data.creditScope !== null;
}
