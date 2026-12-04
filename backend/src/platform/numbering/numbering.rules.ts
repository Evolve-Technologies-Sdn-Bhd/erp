/**
 * Document number format: prefix + running number padded to `digits`.
 * formatDocNo('PO-', 4, 7) → "PO-0007". Numbers past the padding keep growing ("PO-10000"); they are never cut.
 */
export function formatDocNo(prefix: string, digits: number, value: number): string {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`Running number must be a whole number of 1 or more (got ${value})`);
  }
  if (!Number.isInteger(digits) || digits < 1 || digits > 10) {
    throw new Error(`Digits must be between 1 and 10 (got ${digits})`);
  }
  return `${prefix}${String(value).padStart(digits, '0')}`;
}

export type ResetEvery = 'NEVER' | 'MONTH';

/** The period a running number belongs to: "2609" for September 2026 when numbers restart monthly, else null. */
export function periodKeyFor(resetEvery: string, isoDate: string): string | null {
  return resetEvery === 'MONTH' ? `${isoDate.slice(2, 4)}${isoDate.slice(5, 7)}` : null;
}

/**
 * The number to hand out now. A monthly sequence starts again at 1 when the stored period is not this month.
 * Returns the value to use and what to store as the next value and period.
 */
export function nextInSequence(seq: { nextValue: number; resetEvery: string; periodKey: string | null }, isoDate: string) {
  const period = periodKeyFor(seq.resetEvery, isoDate);
  const value = period !== null && seq.periodKey !== period ? 1 : seq.nextValue;
  return { value, storeNext: value + 1, storePeriod: period };
}

/** The longest a document number may be (the docNo columns are 30 wide). A branch prefix counts as 10, an area code 6, their longest. */
const DOC_NO_MAX = 30;

/**
 * Why a numbering format cannot be used, or null (1 Dec 2026, Document types made editable): capitals, digits, - and /
 * around the codes {YYMM}, {YYYY}, {BR}, {AREA} (3 Dec 2026) and one running number of 3 to 8 #, each code once, and short enough for the
 * longest branch prefix. A format that restarts every month needs {YYMM}, or {YYYY} with {MM} (month only, 1 Dec 2026),
 * or the same number would come again.
 */
export function formatProblem(pattern: string, resetEvery: string): string | null {
  const counters = pattern.match(/\{#+\}/g) ?? [];
  if (counters.length !== 1) return 'Put one running number in it, like {####}.';
  const hashes = counters[0]!.length - 2;
  if (hashes < 3 || hashes > 8) return 'The running number has 3 to 8 #, like {####}.';
  for (const code of ['{YYMM}', '{YYYY}', '{MM}', '{BR}', '{AREA}']) if (pattern.split(code).length > 2) return `Use ${code} once.`;
  const rest = pattern.replace(/\{#+\}|\{YYMM\}|\{YYYY\}|\{MM\}|\{BR\}|\{AREA\}/g, '');
  if (/[{}]/.test(rest)) return 'Use only the codes {YYMM}, {YYYY}, {MM}, {BR}, {AREA} and {####}.';
  if (!/^[A-Z0-9\-/]*$/.test(rest)) return 'Use capitals, digits, - and / around the codes.';
  const longest = rest.length + hashes + (pattern.includes('{YYMM}') ? 4 : 0) + (pattern.includes('{YYYY}') ? 4 : 0) + (pattern.includes('{MM}') ? 2 : 0) + (pattern.includes('{BR}') ? 10 : 0) + (pattern.includes('{AREA}') ? 6 : 0);
  if (longest > DOC_NO_MAX) return `Numbers would be too long: at most ${DOC_NO_MAX} characters.`;
  const monthAndYear = pattern.includes('{YYMM}') || (pattern.includes('{YYYY}') && pattern.includes('{MM}'));
  if (resetEvery === 'MONTH' && !monthAndYear) return 'Numbers that restart every month need {YYMM}, or {YYYY} with {MM}, or the same number would come again.';
  return null;
}

/**
 * Applies a numbering format: {YYMM} → 2609, {YYYY} → 2026, {MM} → 09, {BR} → the branch's document prefix, {AREA} → the area's short code, {####} → running number padded to
 * the number of #. formatPattern('EQ-{YYMM}-{####}', 11, '2026-09-29') → "EQ-2609-0011".
 */
export function formatPattern(pattern: string, value: number, isoDate: string, branchCode?: string | null, areaCode?: string | null): string {
  if (!/\{#+\}/.test(pattern)) throw new Error(`Numbering format needs a running number like {####} (got "${pattern}")`);
  if (pattern.includes('{BR}') && !branchCode) throw new Error(`Numbering format "${pattern}" needs a branch code`);
  if (pattern.includes('{AREA}') && !areaCode) throw new Error(`Numbering format "${pattern}" needs an area code`);
  return pattern
    .replace('{YYYY}', isoDate.slice(0, 4))
    .replace('{YYMM}', `${isoDate.slice(2, 4)}${isoDate.slice(5, 7)}`)
    .replace('{MM}', isoDate.slice(5, 7))
    .replace('{BR}', branchCode ?? '')
    .replace('{AREA}', areaCode ?? '')
    .replace(/\{(#+)\}/, (_m, hashes: string) => formatDocNo('', hashes.length, value));
}
