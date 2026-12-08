/**
 * Postcodes (7 Dec 2026, a client's "postcode & area" list): a postcode's place names, state and area, so the
 * postcode of a new customer fills in its state and area. Read from the company's workbook, one sheet per area or one
 * sheet in all, with the columns Postal Code, Location, State and Warehouse Code (the area). Pure functions.
 */
import type { FieldError } from '../../platform/http/errors';
import { normalPostcode, stateName, type MyState } from '../../platform/address/address';

/** A postcode row as it is kept. */
export interface PostcodeRow {
  postcode: string;
  location: string;
  state: MyState;
  areaName: string;
}

/** A row of the workbook, where it was. */
export interface SheetRow {
  sheet: string;
  row: number;
  cells: Record<'postcode' | 'location' | 'state' | 'area', string>;
}

export interface PostcodeProblem {
  sheet: string;
  row: number;
  postcode: string;
  message: string;
}

const HEADERS: Record<keyof SheetRow['cells'], string[]> = {
  postcode: ['postal code', 'postcode', 'post code', 'poskod'],
  location: ['location', 'city', 'town', 'place', 'bandar'],
  state: ['state', 'negeri'],
  area: ['warehouse code', 'area', 'warehouse', 'area code'],
};

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * The rows of every sheet that has the four columns (the header in its first non-empty row). A sheet without them is
 * named, so a wrong file says why it was not read.
 */
export function readSheets(sheets: { name: string; rows: string[][] }[]): { rows: SheetRow[]; skipped: string[] } {
  const rows: SheetRow[] = [];
  const skipped: string[] = [];
  for (const sheet of sheets) {
    const headerAt = sheet.rows.findIndex((r) => r.some((c) => c.trim()));
    const header = (sheet.rows[headerAt] ?? []).map(norm);
    const at = Object.fromEntries(Object.entries(HEADERS).map(([key, names]) => [key, header.findIndex((h) => names.includes(h))])) as Record<keyof SheetRow['cells'], number>;
    if (headerAt < 0 || Object.values(at).some((i) => i < 0)) {
      if (sheet.rows.some((r) => r.some((c) => c.trim()))) skipped.push(sheet.name);
      continue;
    }
    sheet.rows.slice(headerAt + 1).forEach((cells, i) => {
      if (!cells.some((c) => c.trim())) return;
      rows.push({
        sheet: sheet.name,
        row: headerAt + i + 2,
        cells: { postcode: cells[at.postcode] ?? '', location: cells[at.location] ?? '', state: cells[at.state] ?? '', area: cells[at.area] ?? '' },
      });
    });
  }
  return { rows, skipped };
}

/** The place name as kept: trimmed, single spaces, upper case as the list writes it. */
export const locationText = (value: string) => value.trim().replace(/\s+/g, ' ').toUpperCase().slice(0, 100);

/** An area's short code for document numbers (QUO-KL2026110001): 1 to 6 capitals and digits. */
const AREA_CODE = /^[A-Z0-9]{1,6}$/;

/** A new area added with the postcodes: its name as the file writes it, and its short code when the name can be one. */
export interface NewArea {
  name: string;
  /** The name itself when it is 1 to 6 capitals and digits (KL) and no other area has that code; else null, to add by hand. */
  code: string | null;
}

/**
 * Checks every row: a postcode of up to five digits (a lost leading zero comes back), a place name, a state of
 * Malaysia and an area. An area not on the company's list is added with the postcodes (7 Dec 2026, the user's
 * choice), its short code taken from the name where it can be one; an inactive one is a problem. A postcode in two
 * areas is a problem on its later rows; the same postcode and place twice is kept once.
 */
export function planPostcodes(
  rows: SheetRow[],
  areas: { name: string; isActive: boolean; code?: string | null }[],
): { ok: PostcodeRow[]; problems: PostcodeProblem[]; newAreas: NewArea[] } {
  const areaByKey = new Map<string, { name: string; isActive: boolean }>(areas.map((a) => [a.name.trim().toLowerCase(), a]));
  const codesTaken = new Set(areas.map((a) => a.code).filter((c): c is string => Boolean(c)));
  const newAreas: NewArea[] = [];
  const ok: PostcodeRow[] = [];
  const problems: PostcodeProblem[] = [];
  const areaOf = new Map<string, string>();
  const seen = new Set<string>();
  for (const r of rows) {
    const fail = (message: string) => problems.push({ sheet: r.sheet, row: r.row, postcode: r.cells.postcode.trim(), message });
    const postcode = normalPostcode(r.cells.postcode);
    if (!postcode) {
      fail(`"${r.cells.postcode.trim() || '(empty)'}" is not a postcode: up to 5 digits.`);
      continue;
    }
    const location = locationText(r.cells.location);
    if (!location) {
      fail('The place name (Location) is empty.');
      continue;
    }
    const state = stateName(r.cells.state);
    if (!state) {
      fail(`"${r.cells.state.trim() || '(empty)'}" is not a state of Malaysia.`);
      continue;
    }
    const areaText = r.cells.area.trim().replace(/\s+/g, ' ').toUpperCase();
    if (!areaText) {
      fail('The area (Warehouse Code) is empty.');
      continue;
    }
    if (areaText.length > 50) {
      fail(`Area ${areaText} is longer than 50 characters.`);
      continue;
    }
    let area = areaByKey.get(areaText.toLowerCase());
    if (!area) {
      // Not on the list yet: added with the postcodes.
      const code = AREA_CODE.test(areaText) && !codesTaken.has(areaText) ? areaText : null;
      if (code) codesTaken.add(code);
      newAreas.push({ name: areaText, code });
      area = { name: areaText, isActive: true };
      areaByKey.set(areaText.toLowerCase(), area);
    }
    if (!area.isActive) {
      fail(`Area ${area.name} is inactive. Make it active in Reference Lists first.`);
      continue;
    }
    const before = areaOf.get(postcode);
    if (before && before !== area.name) {
      fail(`${postcode} is already in area ${before}; a postcode is in one area only.`);
      continue;
    }
    areaOf.set(postcode, area.name);
    const key = `${postcode}|${location}`;
    if (seen.has(key)) continue;
    seen.add(key);
    ok.push({ postcode, location, state, areaName: area.name });
  }
  return { ok, problems, newAreas };
}

/** One postcode's answer: its state and area, and its place names to pick from. Null when the list does not have it. */
export function postcodeAnswer(postcode: string, rows: { location: string; state: string; areaName: string }[]): { postcode: string; state: string; area: string; locations: string[] } | null {
  if (!rows.length) return null;
  const first = rows[0]!;
  return { postcode, state: first.state, area: first.areaName, locations: [...new Set(rows.map((r) => r.location))].sort((a, b) => a.localeCompare(b)) };
}

/** One row typed on the Postcodes page. */
export function rowErrors(input: { postcode: string; location: string; state: string; areaName: string }, areas: { name: string; isActive: boolean }[], otherArea: string | null): FieldError[] {
  const errors: FieldError[] = [];
  const postcode = normalPostcode(input.postcode);
  if (!postcode) errors.push({ field: 'postcode', message: 'A postcode is 5 digits.' });
  if (!locationText(input.location)) errors.push({ field: 'location', message: 'Type the place name.' });
  if (!stateName(input.state)) errors.push({ field: 'state', message: 'Pick the state from the list.' });
  const area = areas.find((a) => a.name === input.areaName);
  if (!area || !area.isActive) errors.push({ field: 'areaName', message: 'Pick the area from the list.' });
  else if (otherArea && otherArea !== area.name) errors.push({ field: 'areaName', message: `${postcode} is in area ${otherArea}; a postcode is in one area only.` });
  return errors;
}
