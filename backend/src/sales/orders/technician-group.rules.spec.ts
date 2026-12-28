import { asksTechnicianGroup, hasPackageLine, pickTechnicianGroup, technicianGroupRefusal, TECHNICIAN_GROUP_REQUIRED } from './technician-group.rules';

const groups = [
  { name: 'INSTALL-IN&OUT', description: 'DELIVERY & INSTALLATION IN & OUT', isActive: true },
  { name: 'SUB-INSTALL-COMBO', description: 'DELIVERY & INSTALLATION INDOOR 3M TUBING', kind: 'INSTALLATION', isActive: true },
  { name: 'OLD-GROUP', description: 'Old', isActive: false },
  { name: 'DEL-KL', description: 'DELIVERY ONLY KLANG VALLEY', kind: 'DELIVERY', isActive: true },
  { name: 'CNC', description: 'CASH AND CARRY', kind: 'COLLECT', isActive: true },
];
const none = { group: null, text: null };
const PKG = true;

describe('technician groups on the order (7 Dec 2026)', () => {
  it('keeps a group of the option on an order with a package, with its description', () => {
    expect(pickTechnicianGroup('INSTALLATION', PKG, 'sub-install-combo', none, groups, false)).toEqual({ group: 'SUB-INSTALL-COMBO', text: 'DELIVERY & INSTALLATION INDOOR 3M TUBING', error: null });
    expect(pickTechnicianGroup('DELIVERY', PKG, 'DEL-KL', none, groups, false)).toEqual({ group: 'DEL-KL', text: 'DELIVERY ONLY KLANG VALLEY', error: null });
    expect(pickTechnicianGroup('COLLECT', PKG, 'CNC', none, groups, false)).toEqual({ group: 'CNC', text: 'CASH AND CARRY', error: null });
  });

  it('keeps the current one when not sent, clears it on empty', () => {
    const current = { group: 'INSTALL-IN&OUT', text: 'as it was' };
    expect(pickTechnicianGroup('INSTALLATION', PKG, undefined, current, groups, false)).toEqual({ group: 'INSTALL-IN&OUT', text: 'as it was', error: null });
    expect(pickTechnicianGroup('INSTALLATION', PKG, '', current, groups, false)).toEqual({ group: null, text: null, error: null });
  });

  it('refuses an unknown or inactive group, but an inactive one the order has may stay', () => {
    expect(pickTechnicianGroup('INSTALLATION', PKG, 'NOPE', none, groups, false).error).toBe('Pick the technician group from the list.');
    expect(pickTechnicianGroup('INSTALLATION', PKG, 'OLD-GROUP', none, groups, false).error).toBe('Pick the technician group from the list.');
    expect(pickTechnicianGroup('INSTALLATION', PKG, 'OLD-GROUP', { group: 'OLD-GROUP', text: 'Old' }, groups, false).error).toBeNull();
  });

  it('does not change the group once the installer is booked', () => {
    const current = { group: 'INSTALL-IN&OUT', text: 'x' };
    expect(pickTechnicianGroup('INSTALLATION', PKG, 'SUB-INSTALL-COMBO', current, groups, true).error).toMatch(/already booked/);
    expect(pickTechnicianGroup('INSTALLATION', PKG, 'INSTALL-IN&OUT', current, groups, true).error).toBeNull();
  });

  it('needs the group to release an order with a package once the company keeps one of that kind', () => {
    expect(technicianGroupRefusal('INSTALLATION', PKG, null, groups)).toBe(TECHNICIAN_GROUP_REQUIRED);
    expect(technicianGroupRefusal('INSTALLATION', PKG, 'INSTALL-IN&OUT', groups)).toBeNull();
    expect(technicianGroupRefusal('DELIVERY', PKG, null, groups)).toBe('Pick the technician group that delivers this order.');
    expect(technicianGroupRefusal('COLLECT', PKG, null, groups)).toBe('Pick the Cash and Carry group of this order.');
    expect(technicianGroupRefusal('DELIVERY', PKG, null, groups.filter((g) => g.kind !== 'DELIVERY'))).toBeNull();
    expect(technicianGroupRefusal('INSTALLATION', PKG, null, [])).toBeNull();
  });
});

describe('technician groups by option, package orders only (28 Dec 2026)', () => {
  it('asks only an order with an option and a package line', () => {
    expect(hasPackageLine([{ packageCode: null }, { packageCode: 'PK-1' }])).toBe(true);
    expect(hasPackageLine([{ packageCode: null }, {}])).toBe(false);
    expect(asksTechnicianGroup('DELIVERY', true)).toBe(true);
    expect(asksTechnicianGroup('INSTALLATION', false)).toBe(false);
    expect(asksTechnicianGroup(null, true)).toBe(false);
  });

  it('keeps no group, and needs none, on an order of items alone', () => {
    expect(pickTechnicianGroup('INSTALLATION', false, 'SUB-INSTALL-COMBO', none, groups, false)).toEqual({ group: null, text: null, error: null });
    expect(technicianGroupRefusal('INSTALLATION', false, null, groups)).toBeNull();
  });

  it('refuses a group of another option, and drops the kept one quietly when the option changes', () => {
    expect(pickTechnicianGroup('DELIVERY', PKG, 'SUB-INSTALL-COMBO', none, groups, false).error).toBe('SUB-INSTALL-COMBO is not a Delivery group. Pick one from the list.');
    expect(pickTechnicianGroup('INSTALLATION', PKG, 'CNC', none, groups, false).error).toBe('CNC is not an Installation group. Pick one from the list.');
    expect(pickTechnicianGroup('DELIVERY', PKG, undefined, { group: 'SUB-INSTALL-COMBO', text: 'x' }, groups, false)).toEqual({ group: null, text: null, error: null });
  });
});
