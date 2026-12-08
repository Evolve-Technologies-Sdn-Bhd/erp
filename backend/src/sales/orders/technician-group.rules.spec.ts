import { pickTechnicianGroup, technicianGroupRefusal, TECHNICIAN_GROUP_REQUIRED } from './technician-group.rules';

const groups = [
  { name: 'INSTALL-IN&OUT', description: 'DELIVERY & INSTALLATION IN & OUT', isActive: true },
  { name: 'SUB-INSTALL-COMBO', description: 'DELIVERY & INSTALLATION INDOOR 3M TUBING', isActive: true },
  { name: 'OLD-GROUP', description: 'Old', isActive: false },
];
const none = { group: null, text: null };

describe('technician groups on the order (7 Dec 2026)', () => {
  it('keeps a group on an installation only, with its description', () => {
    expect(pickTechnicianGroup('INSTALLATION', 'sub-install-combo', none, groups, false)).toEqual({ group: 'SUB-INSTALL-COMBO', text: 'DELIVERY & INSTALLATION INDOOR 3M TUBING', error: null });
    expect(pickTechnicianGroup('DELIVERY', 'SUB-INSTALL-COMBO', none, groups, false)).toEqual({ group: null, text: null, error: null });
  });

  it('keeps the current one when not sent, clears it on empty', () => {
    const current = { group: 'INSTALL-IN&OUT', text: 'as it was' };
    expect(pickTechnicianGroup('INSTALLATION', undefined, current, groups, false)).toEqual({ group: 'INSTALL-IN&OUT', text: 'as it was', error: null });
    expect(pickTechnicianGroup('INSTALLATION', '', current, groups, false)).toEqual({ group: null, text: null, error: null });
  });

  it('refuses an unknown or inactive group, but an inactive one the order has may stay', () => {
    expect(pickTechnicianGroup('INSTALLATION', 'NOPE', none, groups, false).error).toBe('Pick the technician group from the list.');
    expect(pickTechnicianGroup('INSTALLATION', 'OLD-GROUP', none, groups, false).error).toBe('Pick the technician group from the list.');
    expect(pickTechnicianGroup('INSTALLATION', 'OLD-GROUP', { group: 'OLD-GROUP', text: 'Old' }, groups, false).error).toBeNull();
  });

  it('does not change the group once the installer is booked', () => {
    const current = { group: 'INSTALL-IN&OUT', text: 'x' };
    expect(pickTechnicianGroup('INSTALLATION', 'SUB-INSTALL-COMBO', current, groups, true).error).toMatch(/already booked/);
    expect(pickTechnicianGroup('INSTALLATION', 'INSTALL-IN&OUT', current, groups, true).error).toBeNull();
  });

  it('needs the group to release an installation once the company keeps any', () => {
    expect(technicianGroupRefusal('INSTALLATION', null, groups)).toBe(TECHNICIAN_GROUP_REQUIRED);
    expect(technicianGroupRefusal('INSTALLATION', 'INSTALL-IN&OUT', groups)).toBeNull();
    expect(technicianGroupRefusal('DELIVERY', null, groups)).toBeNull();
    expect(technicianGroupRefusal('INSTALLATION', null, [])).toBeNull();
  });
});
