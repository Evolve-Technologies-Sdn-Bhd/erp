/**
 * Fairs on the order (7 Dec 2026, a client): a sales type that asks for a fair (Fair) makes the order pick the fair it
 * was sold at, from the FAIR gift events open on the order's date (from the fair's first day to its valid date, so
 * late orders still can). The fair's gifts go only to that order; promotions go to every order as before. Pure.
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "3 – 6 Dec 2026", as a fair is shown when picked. */
export function fairDates(runsFrom: string, runsUntil: string | null): string {
  const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
  // Fixed short names: the runtime's locale data writes September as "Sept" in some places.
  const month = (iso: string) => MONTHS[d(iso).getUTCMonth()]!;
  const from = d(runsFrom);
  if (!runsUntil || runsUntil === runsFrom) return `${from.getUTCDate()} ${month(runsFrom)} ${from.getUTCFullYear()}`;
  const until = d(runsUntil);
  if (from.getUTCFullYear() === until.getUTCFullYear() && from.getUTCMonth() === until.getUTCMonth()) return `${from.getUTCDate()} – ${until.getUTCDate()} ${month(runsUntil)} ${until.getUTCFullYear()}`;
  if (from.getUTCFullYear() === until.getUTCFullYear()) return `${from.getUTCDate()} ${month(runsFrom)} – ${until.getUTCDate()} ${month(runsUntil)} ${until.getUTCFullYear()}`;
  return `${from.getUTCDate()} ${month(runsFrom)} ${from.getUTCFullYear()} – ${until.getUTCDate()} ${month(runsUntil)} ${until.getUTCFullYear()}`;
}

/** "STADIUM BUKIT JALIL · 3 – 6 Dec 2026": what the order keeps and shows. */
export const fairLabel = (f: { name: string; runsFrom: string; runsUntil: string | null }) => `${f.name} · ${fairDates(f.runsFrom, f.runsUntil)}`.slice(0, 160);

/**
 * The fair the order keeps after a save. `sent` undefined keeps the current one; empty clears it. A sales type that does
 * not ask for one keeps none (and refuses one sent); a fair already on the order stays even once it is closed.
 */
export function pickFair(
  asksFair: boolean,
  sent: string | null | undefined,
  current: { code: string; name: string } | null,
  open: { code: string; name: string; runsFrom: string; runsUntil: string | null }[],
  docDate: string,
): { fair: { code: string; name: string } | null; error: string | null } {
  const wanted = sent === undefined ? (current?.code ?? null) : sent?.trim().toUpperCase() || null;
  if (!asksFair) return { fair: null, error: sent ? 'This sales type does not ask for a fair. Pick a sales type that does, or leave the fair empty.' : null };
  if (!wanted) return { fair: null, error: null };
  if (current && wanted === current.code) return { fair: current, error: null };
  const f = open.find((x) => x.code === wanted);
  if (!f) return { fair: null, error: `${wanted} is not a fair open for orders dated ${docDate}. Pick one from the list.` };
  return { fair: { code: f.code, name: fairLabel(f) }, error: null };
}

/** Release needs the fair when the order's sales type asks for one. */
export function fairRefusal(asksFair: boolean, fairCode: string | null): string | null {
  return asksFair && !fairCode ? 'Pick the fair this order was sold at.' : null;
}
