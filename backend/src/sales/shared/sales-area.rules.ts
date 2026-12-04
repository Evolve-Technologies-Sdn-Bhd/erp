/**
 * Which area a sales document's number carries ({AREA}, 3 Dec 2026, the client's answer): the delivery or installation
 * area picked on the order, else the customer's own area in Core. Areas are matched by name, in any case. An area with
 * no short code uses its name when the name is typed as a code (JH, KL: 4 Dec 2026, the client named them so);
 * otherwise it counts as none. Pure functions.
 */
/** Typed as a code: capitals and digits only, up to 6 (JH, KL; not Sabah or Ipoh). */
const CODE_LIKE = /^[A-Z0-9]{1,6}$/;

/** The short code of an area name, or null when it has none and its name is not code-like. */
function codeOfArea(areas: readonly { name: string; code: string | null }[], name: string | null | undefined): string | null {
  const n = name?.trim();
  if (!n) return null;
  const row = areas.find((a) => a.name.toLowerCase() === n.toLowerCase());
  if (row?.code) return row.code;
  const asListed = row?.name ?? n;
  return CODE_LIKE.test(asListed) ? asListed : null;
}

export function areaCodeFor(areas: readonly { name: string; code: string | null }[], deliveryArea: string | null | undefined, customerArea: string | null | undefined): string | null {
  return codeOfArea(areas, deliveryArea) ?? codeOfArea(areas, customerArea);
}

/**
 * Why a document has no area for its number, in words the person can act on; null when it has one.
 * `who` names the customer, as "C-0001 Lim Siew Ling".
 */
export function areaMissingText(areas: readonly { name: string; code: string | null }[], deliveryArea: string | null | undefined, customerArea: string | null | undefined, who: string): string | null {
  if (areaCodeFor(areas, deliveryArea, customerArea)) return null;
  const named = [deliveryArea, customerArea].map((a) => a?.trim()).filter((a): a is string => Boolean(a));
  if (!named.length) return `The document number needs an area, and ${who} has none. Give the customer an area in Core › Customers, or pick the delivery area on the order, then save again.`;
  return `The document number needs the area's short code, and “${named[0]}” has none. Add it in Core › Reference Lists › Areas, then save again.`;
}
