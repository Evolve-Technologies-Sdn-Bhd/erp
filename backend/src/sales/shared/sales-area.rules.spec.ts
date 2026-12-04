import { areaCodeFor, areaMissingText } from './sales-area.rules';

describe('areaCodeFor (3 Dec 2026)', () => {
  const areas = [{ name: 'Kuala Lumpur', code: 'KL' }, { name: 'Johor', code: 'JH' }, { name: 'Sabah', code: null }];
  it('takes the delivery area first, then the customer’s area', () => {
    expect(areaCodeFor(areas, 'Johor', 'Kuala Lumpur')).toBe('JH');
    expect(areaCodeFor(areas, null, 'Kuala Lumpur')).toBe('KL');
    expect(areaCodeFor(areas, 'kuala lumpur ', null)).toBe('KL');
  });
  it('counts an area without a short code as none, unless its name is a code itself', () => {
    expect(areaCodeFor(areas, 'Sabah', 'Johor')).toBe('JH');
    expect(areaCodeFor(areas, 'Penang Island', null)).toBeNull();
    expect(areaCodeFor(areas, null, null)).toBeNull();
    // 4 Dec 2026: areas named JH and KL with no code use their names.
    expect(areaCodeFor([{ name: 'JH', code: null }], null, 'jh')).toBe('JH');
  });

  it('says what is missing, in words the person can act on', () => {
    expect(areaMissingText(areas, null, null, 'C-0001 Lim Siew Ling')).toMatch(/C-0001 Lim Siew Ling has none/);
    expect(areaMissingText(areas, null, 'Penang Island', 'C-0001 Lim Siew Ling')).toMatch(/“Penang Island” has none/);
    expect(areaMissingText(areas, null, 'Johor', 'C-0001')).toBeNull();
  });
});
