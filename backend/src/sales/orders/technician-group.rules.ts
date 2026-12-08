/**
 * Technician groups on the sales order (7 Dec 2026, a client): an installation order picks who installs, one of Core's
 * technician groups (INSTALL-IN&OUT, SUB-INSTALL-COMBO …), once the company keeps any. The order keeps the group and
 * its description, printed as a line like the client's own sales order. The group cannot change once the installer is
 * booked; before that the office may change it from the job (Service). Pure functions.
 */

export interface TechnicianGroupRow {
  name: string;
  description: string | null;
  isActive: boolean;
}

export const TECHNICIAN_GROUP_REQUIRED = 'Pick the technician group that installs this order.';

/**
 * The group the order keeps after a save. `sent` undefined keeps the current one; empty clears it. Only an
 * installation keeps one. A group the order already has may stay even when made inactive since.
 */
export function pickTechnicianGroup(
  installOption: string | null,
  sent: string | null | undefined,
  current: { group: string | null; text: string | null },
  groups: TechnicianGroupRow[],
  booked: boolean,
): { group: string | null; text: string | null; error: string | null } {
  if (installOption !== 'INSTALLATION') return { group: null, text: null, error: null };
  const wanted = sent === undefined ? current.group : sent?.trim().toUpperCase() || null;
  if ((wanted ?? null) !== (current.group ?? null) && booked) {
    return { group: current.group, text: current.text, error: 'The installer is already booked, so the technician group cannot change. Ask the office to take the job off the board first.' };
  }
  if (!wanted) return { group: null, text: null, error: null };
  const row = groups.find((g) => g.name.toUpperCase() === wanted);
  if (!row || (!row.isActive && wanted !== current.group)) return { group: null, text: null, error: 'Pick the technician group from the list.' };
  return { group: row.name, text: wanted === current.group && current.text ? current.text : row.description, error: null };
}

/** Release needs the group for an installation once the company keeps any active one. */
export function technicianGroupRefusal(installOption: string | null, group: string | null, groups: TechnicianGroupRow[]): string | null {
  return installOption === 'INSTALLATION' && !group && groups.some((g) => g.isActive) ? TECHNICIAN_GROUP_REQUIRED : null;
}
