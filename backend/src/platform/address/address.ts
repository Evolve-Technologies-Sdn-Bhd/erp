/**
 * Address building blocks shared by modules (no business rules): the states and federal territories of Malaysia as
 * an address names them, and the shape of a postcode. One country for now (CLAUDE.md → Phase 5, *Not in this phase*).
 */
export const MY_STATES = [
  'Johor', 'Kedah', 'Kelantan', 'Melaka', 'Negeri Sembilan', 'Pahang', 'Perak', 'Perlis', 'Pulau Pinang', 'Sabah', 'Sarawak',
  'Selangor', 'Terengganu', 'W.P. Kuala Lumpur', 'W.P. Labuan', 'W.P. Putrajaya',
] as const;

/** Five digits, or empty for none. */
export const POSTCODE_OR_EMPTY = /^(\d{5})?$/;
export const POSTCODE_MESSAGE = 'A postcode is 5 digits.';
export const STATE_MESSAGE = 'Pick the state from the list.';

export type MyState = (typeof MY_STATES)[number];

/**
 * A postcode as lists and spreadsheets write it (7 Dec 2026): "05000", 5000 (a number that lost its leading zero) or
 * " 05000 ". Null when it is not one to five digits.
 */
export function normalPostcode(value: unknown): string | null {
  const text = typeof value === 'number' ? String(Math.trunc(value)) : typeof value === 'string' ? value.trim() : '';
  return /^\d{1,5}$/.test(text) ? text.padStart(5, '0') : null;
}

const STATE_ALIASES: Record<string, MyState> = {
  'kuala lumpur': 'W.P. Kuala Lumpur', 'wp kuala lumpur': 'W.P. Kuala Lumpur', 'w.p. kuala lumpur': 'W.P. Kuala Lumpur', 'wilayah persekutuan kuala lumpur': 'W.P. Kuala Lumpur', kl: 'W.P. Kuala Lumpur',
  labuan: 'W.P. Labuan', 'wp labuan': 'W.P. Labuan', 'w.p. labuan': 'W.P. Labuan', 'wilayah persekutuan labuan': 'W.P. Labuan',
  putrajaya: 'W.P. Putrajaya', 'wp putrajaya': 'W.P. Putrajaya', 'w.p. putrajaya': 'W.P. Putrajaya', 'wilayah persekutuan putrajaya': 'W.P. Putrajaya',
  penang: 'Pulau Pinang', 'pulau pinang': 'Pulau Pinang', 'p. pinang': 'Pulau Pinang',
  malacca: 'Melaka', melaka: 'Melaka', 'negeri sembilan': 'Negeri Sembilan', 'n. sembilan': 'Negeri Sembilan',
};

/** A state as lists write it ("KUALA LUMPUR", "Penang", "johor") → the name MY_STATES uses, or null. */
export function stateName(value: unknown): MyState | null {
  const key = typeof value === 'string' ? value.trim().toLowerCase().replace(/\s+/g, ' ') : '';
  if (!key) return null;
  return STATE_ALIASES[key] ?? MY_STATES.find((s) => s.toLowerCase() === key) ?? null;
}
