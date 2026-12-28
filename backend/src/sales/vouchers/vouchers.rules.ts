import type { Prisma } from '@prisma/client';
import { dec, type DecimalInput } from '../../platform/http/decimal';
import type { FieldError } from '../../platform/http/errors';

/**
 * The voucher list (phase 5, the Sales Support answer): Sales Support sets up each voucher with its amount, its dates and
 * how many orders may use it; salespeople pick one on the order and never type an amount. On with the Sales Flow switch
 * "Vouchers come from the voucher list". Pure functions, tested in vouchers.rules.spec.ts.
 */
export type VoucherStatus = 'SCHEDULED' | 'RUNNING' | 'USED_UP' | 'ENDED';
export const VOUCHER_STATUS_LABEL: Record<VoucherStatus, string> = { SCHEDULED: 'Scheduled', RUNNING: 'Running', USED_UP: 'Used up', ENDED: 'Ended' };

export interface VoucherDates {
  validFrom: string;
  validUntil: string | null;
  maxUses: number | null;
}

/** Where a voucher stands on a day, with how many orders use it. Used up is said before ended. */
export function voucherStatus(v: VoucherDates, uses: number, on: string): VoucherStatus {
  if (v.validUntil && v.validUntil < on) return 'ENDED';
  if (v.maxUses !== null && uses >= v.maxUses) return 'USED_UP';
  return v.validFrom > on ? 'SCHEDULED' : 'RUNNING';
}

const NO = /^[A-Z0-9][A-Z0-9@._-]{1,29}$/;
const MONEY = /^\d{1,15}(\.\d{1,2})?$/;

export type VoucherKind = 'VOUCHER' | 'REBATE';

export interface VoucherFields {
  voucherNo: string;
  description: string;
  amount: string;
  validFrom: string;
  validUntil: string | null;
  maxUses: number | null;
  /** 3 Dec 2026, the client's answers: a cash rebate shares the list; either may be limited. */
  kind: VoucherKind;
  /** null: every area; else the areas' short codes. */
  areaCodes: string[] | null;
  /** null: every branch. */
  branchCodes: string[] | null;
  /** null: any order; else only with these packages, off their price. A cash rebate always names some. */
  packageCodes: string[] | null;
}

/** "KL,JH" ↔ ['KL', 'JH']; empty is null (no limit). */
export const listOf = (v: string | null | undefined): string[] | null => {
  const items = (v ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  return items.length ? items : null;
};
export const joinList = (v: readonly string[] | null | undefined): string | null => (v && v.length ? [...new Set(v.map((x) => x.trim()).filter(Boolean))].join(',') : null);

export const cleanVoucherNo = (v: string) => v.trim().toUpperCase();

/** Whether a voucher's package list names a package. */
export const namesPackage = (packageCodes: string | null | undefined, code: string) => (listOf(packageCodes) ?? []).includes(code);

/** The column's width (sal_voucher.packageCodes). */
export const PACKAGE_LIST_MAX = 1000;

/**
 * A duplicated package added to a voucher that lists the package it was copied from (28 Dec 2026). Nothing changes
 * when the voucher no longer lists that package, already lists the copy, or has ended; a list too long to keep is said.
 */
export function addCopiedPackage(
  v: { packageCodes: string | null; validUntil: string | null },
  from: string,
  to: string,
  today: string,
): { packageCodes: string; note: null } | { packageCodes: null; note: string } {
  if (v.validUntil && v.validUntil < today) return { packageCodes: null, note: 'it has ended' };
  if (!namesPackage(v.packageCodes, from)) return { packageCodes: null, note: `it no longer lists ${from}` };
  if (namesPackage(v.packageCodes, to)) return { packageCodes: null, note: `it already lists ${to}` };
  const next = joinList([...(listOf(v.packageCodes) ?? []), to])!;
  if (next.length > PACKAGE_LIST_MAX) return { packageCodes: null, note: 'its package list is full' };
  return { packageCodes: next, note: null };
}

/** What a voucher needs. `used`: orders use it, so its number and amount stay and its uses cannot go below them. */
export function voucherErrors(v: VoucherFields, used: { uses: number; voucherNo: string; amount: DecimalInput } | null = null): FieldError[] {
  const errors: FieldError[] = [];
  if (!NO.test(cleanVoucherNo(v.voucherNo))) errors.push({ field: 'voucherNo', message: 'A voucher number has 2 to 30 letters, digits, @ . _ or -.' });
  if (!v.description.trim()) errors.push({ field: 'description', message: 'Say what the voucher is for, like Cash voucher RM 50.' });
  if (!MONEY.test(v.amount.trim()) || dec(v.amount.trim()).lte(0)) errors.push({ field: 'amount', message: 'Amount more than 0, like 50.00.' });
  if (v.validUntil && v.validUntil < v.validFrom) errors.push({ field: 'validUntil', message: 'The last day cannot be before the first.' });
  if (v.maxUses !== null && (!Number.isInteger(v.maxUses) || v.maxUses < 1)) errors.push({ field: 'maxUses', message: 'A whole number of 1 or more, or leave it empty for no limit.' });
  if (v.areaCodes !== null && !v.areaCodes.length) errors.push({ field: 'areaCodes', message: 'Pick at least one area, or untick Area.' });
  if (v.branchCodes !== null && !v.branchCodes.length) errors.push({ field: 'branchCodes', message: 'Pick at least one branch, or untick Branch.' });
  if (v.kind === 'REBATE' && !v.packageCodes?.length) errors.push({ field: 'packageCodes', message: 'Pick the packages the cash rebate is for.' });
  if (used && used.uses > 0) {
    const orders = `${used.uses} ${used.uses === 1 ? 'order uses' : 'orders use'} it`;
    if (cleanVoucherNo(v.voucherNo) !== used.voucherNo) errors.push({ field: 'voucherNo', message: `${orders}: its number stays.` });
    if (MONEY.test(v.amount.trim()) && !dec(v.amount.trim()).eq(dec(used.amount))) errors.push({ field: 'amount', message: `${orders}: its amount stays. End it and add a new voucher.` });
    if (v.maxUses !== null && v.maxUses < used.uses) errors.push({ field: 'maxUses', message: `${orders} already.` });
  }
  return errors;
}

/** The order a voucher is asked for (3 Dec 2026): its area's short code, branch and packages. */
export interface OrderFacts {
  areaCode: string | null;
  branchCode: string;
  packageCodes: string[];
}

export interface VoucherLimits {
  areaCodes: string[] | null;
  branchCodes: string[] | null;
  packageCodes: string[] | null;
}

/**
 * Why this order cannot take a limited voucher, or null (3 Dec 2026). Limited by area and by branch, the order must
 * match both; one limited to packages needs one of them on the order.
 */
export function limitRefusal(no: string, v: VoucherLimits, order: OrderFacts): string | null {
  if (v.areaCodes && (!order.areaCode || !v.areaCodes.includes(order.areaCode))) {
    return order.areaCode ? `${no} is only for ${v.areaCodes.join(', ')}; this order is in ${order.areaCode}.` : `${no} is only for ${v.areaCodes.join(', ')}. Pick the order's delivery area first.`;
  }
  if (v.branchCodes && !v.branchCodes.includes(order.branchCode)) return `${no} is only for ${v.branchCodes.join(', ')}; this order is from ${order.branchCode}.`;
  if (v.packageCodes && !v.packageCodes.some((p) => order.packageCodes.includes(p))) return `${no} is only with ${v.packageCodes.join(', ')}. Add one of them first.`;
  return null;
}

/** Why an order of this date cannot take a voucher, or null. */
export function cannotUse(no: string, v: (VoucherDates & { uses: number }) | null, orderDate: string): string | null {
  if (!v) return `${no} is not on the voucher list. Pick one from the list.`;
  const status = voucherStatus(v, v.uses, orderDate);
  if (status === 'SCHEDULED') return `${no} starts on ${v.validFrom}.`;
  if (status === 'ENDED') return `${no} ended on ${v.validUntil}.`;
  if (status === 'USED_UP') return `${no} is used up: ${v.uses} of ${v.maxUses} orders.`;
  return null;
}

/** "2 of 50", "2", for the list. */
export const usesText = (uses: number, maxUses: number | null) => (maxUses === null ? String(uses) : `${uses} of ${maxUses}`);

export interface ListedVoucher extends VoucherDates, VoucherLimits {
  voucherNo: string;
  description: string;
  amount: Prisma.Decimal;
  uses: number;
  kind: VoucherKind;
}

/**
 * The order's vouchers and cash rebates as the list has them: number, name, amount and kind from the list, the tax they
 * lower as asked, and for one limited to packages the package it comes off (the only one on the order, or the one
 * asked). One the order already has stays as it is, even when it has ended since. `uses` counts other orders' uses;
 * uses on this order are added as they come.
 */
export function fromList<V extends { voucherNo: string; amount: DecimalInput; description?: string | null; taxCode?: string | null; kind?: string | null; packageCode?: string | null }>(
  asked: V[], listed: ListedVoucher[], kept: { voucherNo: string; amount: DecimalInput; description: string; kind?: string; packageCode?: string | null }[], orderDate: string, order: OrderFacts,
): { vouchers: V[]; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const keptLeft = [...kept];
  const usedHere = new Map<string, number>();
  const vouchers = asked.map((v, i) => {
    const no = cleanVoucherNo(v.voucherNo);
    const kind = v.kind === 'REBATE' ? 'REBATE' : 'VOUCHER';
    const at = keptLeft.findIndex((k) => k.voucherNo === no && (k.kind ?? 'VOUCHER') === kind && (!v.packageCode || (k.packageCode ?? null) === v.packageCode));
    if (at >= 0) {
      const had = keptLeft.splice(at, 1)[0]!;
      return { ...v, voucherNo: no, kind, amount: had.amount, description: had.description, packageCode: had.packageCode ?? null };
    }
    const row = listed.find((x) => x.voucherNo === no && x.kind === kind) ?? null;
    const word = kind === 'REBATE' ? 'cash rebate' : 'voucher';
    const notListed = row ? null : no ? `${no} is not on the ${word} list. Pick one from the list.` : `Pick a ${word} from the list.`;
    const counted = row ? { ...row, uses: row.uses + (usedHere.get(no) ?? 0) } : null;
    const why = notListed ?? cannotUse(no, counted, orderDate) ?? limitRefusal(no, row!, order);
    if (why) {
      errors.push({ field: `vouchers[${i}].voucherNo`, message: why });
      return v;
    }
    usedHere.set(no, (usedHere.get(no) ?? 0) + 1);
    let packageCode: string | null = null;
    if (row!.packageCodes) {
      const onOrder = row!.packageCodes.filter((p) => order.packageCodes.includes(p));
      if (v.packageCode && onOrder.includes(v.packageCode)) packageCode = v.packageCode;
      else if (v.packageCode) errors.push({ field: `vouchers[${i}].packageCode`, message: `${no} is only with ${row!.packageCodes.join(', ')}.` });
      else if (onOrder.length === 1) packageCode = onOrder[0]!;
      else errors.push({ field: `vouchers[${i}].packageCode`, message: `Pick which package ${no} comes off: ${onOrder.join(' or ')}.` });
    }
    return { ...v, voucherNo: no, kind, amount: row!.amount, description: row!.description, packageCode };
  });
  return { vouchers, errors };
}
