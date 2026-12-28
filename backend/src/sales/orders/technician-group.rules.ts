/**
 * Technician groups on the sales order (7 Dec 2026, a client): the order picks who installs, one of Core's technician
 * groups (INSTALL-IN&OUT, SUB-INSTALL-COMBO …), once the company keeps any. The order keeps the group and its
 * description, printed as a line like the client's own sales order. The group cannot change once the installer is
 * booked; before that the office may change it from the job (Service). Pure functions.
 *
 * Since 28 Dec 2026 (the client, after the flow was agreed): a group is for one of the order's options, Installation,
 * Delivery or Collect (Cash and Carry), and the order picks one of that kind for whichever option it has. Only an order
 * with a package asks: an order of items alone (à la carte) keeps no group.
 */

export interface TechnicianGroupRow {
  name: string;
  description: string | null;
  /** INSTALLATION, DELIVERY or COLLECT; a group from before 28 Dec 2026 is an installation group. */
  kind?: string | null;
  isActive: boolean;
}

export const TECHNICIAN_GROUP_REQUIRED = 'Pick the technician group that installs this order.';
const REQUIRED: Record<string, string> = {
  INSTALLATION: TECHNICIAN_GROUP_REQUIRED,
  DELIVERY: 'Pick the technician group that delivers this order.',
  COLLECT: 'Pick the Cash and Carry group of this order.',
};
const KIND_WORD: Record<string, string> = { INSTALLATION: 'an Installation', DELIVERY: 'a Delivery', COLLECT: 'a Cash and Carry' };

/** The kind a group is for. */
export const groupKind = (g: Pick<TechnicianGroupRow, 'kind'>) => g.kind || 'INSTALLATION';

/** Whether the order asks for a group at all: it has an option and at least one package line. */
export const asksTechnicianGroup = (installOption: string | null, hasPackage: boolean) => !!installOption && hasPackage;

/** An order line sold in a package. */
export const hasPackageLine = (lines: { packageCode?: string | null }[]) => lines.some((l) => !!l.packageCode);

/**
 * The group the order keeps after a save. `sent` undefined keeps the current one (dropped quietly when it is not for
 * the order's option any more); empty clears it. A group the order already has may stay even when made inactive since.
 */
export function pickTechnicianGroup(
  installOption: string | null,
  hasPackage: boolean,
  sent: string | null | undefined,
  current: { group: string | null; text: string | null },
  groups: TechnicianGroupRow[],
  booked: boolean,
): { group: string | null; text: string | null; error: string | null } {
  if (!asksTechnicianGroup(installOption, hasPackage)) return { group: null, text: null, error: null };
  const wanted = sent === undefined ? current.group : sent?.trim().toUpperCase() || null;
  if ((wanted ?? null) !== (current.group ?? null) && booked) {
    return { group: current.group, text: current.text, error: 'The installer is already booked, so the technician group cannot change. Ask the office to take the job off the board first.' };
  }
  if (!wanted) return { group: null, text: null, error: null };
  const row = groups.find((g) => g.name.toUpperCase() === wanted);
  if (!row || (!row.isActive && wanted !== current.group)) return { group: null, text: null, error: 'Pick the technician group from the list.' };
  if (groupKind(row) !== installOption) {
    if (sent === undefined) return { group: null, text: null, error: null };
    return { group: null, text: null, error: `${row.name} is not ${KIND_WORD[installOption!] ?? 'a'} group. Pick one from the list.` };
  }
  return { group: row.name, text: wanted === current.group && current.text ? current.text : row.description, error: null };
}

/** Release needs the group of the order's option once the company keeps an active group of that kind. */
export function technicianGroupRefusal(installOption: string | null, hasPackage: boolean, group: string | null, groups: TechnicianGroupRow[]): string | null {
  if (!asksTechnicianGroup(installOption, hasPackage) || group) return null;
  return groups.some((g) => g.isActive && groupKind(g) === installOption) ? REQUIRED[installOption!] ?? TECHNICIAN_GROUP_REQUIRED : null;
}
