import { normalPostcode, stateName } from '../../platform/address/address';
import { planPostcodes, postcodeAnswer, readSheets, rowErrors } from './postcodes.rules';

const areas = ['KL', 'JH', 'ML', 'PN', 'EM-SABAH'].map((name) => ({ name, isActive: true }));
const header = ['Postal Code', 'Location', 'State', 'Warehouse Code'];

describe('postcodes (7 Dec 2026)', () => {
  it('reads a postcode as lists write it: the lost leading zero comes back', () => {
    expect(normalPostcode('5000')).toBe('05000');
    expect(normalPostcode(5000)).toBe('05000');
    expect(normalPostcode(' 53300 ')).toBe('53300');
    expect(normalPostcode('533000')).toBeNull();
    expect(normalPostcode('KL')).toBeNull();
  });

  it('names the states as the address list does', () => {
    expect(stateName('KUALA LUMPUR')).toBe('W.P. Kuala Lumpur');
    expect(stateName('LABUAN')).toBe('W.P. Labuan');
    expect(stateName('PUTRAJAYA')).toBe('W.P. Putrajaya');
    expect(stateName('PULAU PINANG')).toBe('Pulau Pinang');
    expect(stateName('penang')).toBe('Pulau Pinang');
    expect(stateName('NEGERI SEMBILAN')).toBe('Negeri Sembilan');
    expect(stateName('SABAH')).toBe('Sabah');
    expect(stateName('Narnia')).toBeNull();
  });

  it('reads every sheet that has the four columns, and names the ones that do not', () => {
    const { rows, skipped } = readSheets([
      { name: 'KL', rows: [header, ['50000', 'KUALA LUMPUR', 'KUALA LUMPUR', 'KL'], ['', '', '', '']] },
      { name: 'PN', rows: [[], header, ['5000', 'ALOR SETAR', 'KEDAH', 'PN']] },
      { name: 'Notes', rows: [['Some notes']] },
      { name: 'Empty', rows: [] },
    ]);
    expect(rows.map((r) => [r.sheet, r.row, r.cells.postcode])).toEqual([['KL', 2, '50000'], ['PN', 3, '5000']]);
    expect(skipped).toEqual(['Notes']);
  });

  it('keeps the good rows and says what is wrong with the others', () => {
    const row = (postcode: string, location: string, state: string, area: string, n = 2) => ({ sheet: 'S', row: n, cells: { postcode, location, state, area } });
    const { ok, problems, newAreas } = planPostcodes(
      [
        row('5000', 'Alor  Setar', 'KEDAH', 'pn'),
        row('5000', 'ALOR SETAR', 'KEDAH', 'PN'), // the same place twice: kept once
        row('88700', 'BEVERLY', 'SABAH', 'EM-SABAH'),
        row('83000', 'BATU PAHAT', 'JOHOR', 'ML'),
        row('83000', 'BATU PAHAT 2', 'JOHOR', 'JH', 6), // a postcode in two areas
        row('99999', 'X', 'Narnia', 'KL', 7),
        row('12345', 'Y', 'JOHOR', 'OLD', 8),
        row('abc', 'Z', 'JOHOR', 'JH', 9),
      ],
      [...areas, { name: 'OLD', isActive: false }],
    );
    expect(newAreas).toEqual([]);
    expect(ok).toEqual([
      { postcode: '05000', location: 'ALOR SETAR', state: 'Kedah', areaName: 'PN' },
      { postcode: '88700', location: 'BEVERLY', state: 'Sabah', areaName: 'EM-SABAH' },
      { postcode: '83000', location: 'BATU PAHAT', state: 'Johor', areaName: 'ML' },
    ]);
    expect(problems.map((p) => [p.row, p.message])).toEqual([
      [6, '83000 is already in area ML; a postcode is in one area only.'],
      [7, '"Narnia" is not a state of Malaysia.'],
      [8, 'Area OLD is inactive. Make it active in Reference Lists first.'],
      [9, '"abc" is not a postcode: up to 5 digits.'],
    ]);
  });

  it('adds the areas the file names that are not on the list, with a short code where the name can be one', () => {
    const row = (postcode: string, area: string) => ({ sheet: 'S', row: 2, cells: { postcode, location: 'X', state: 'SABAH', area } });
    const { ok, problems, newAreas } = planPostcodes(
      [row('88700', 'EM-SABAH'), row('88701', 'em-sabah'), row('20000', 'TR'), row('93000', 'EM-SRW'), row('25000', 'ph')],
      [{ name: 'KL', isActive: true, code: 'KL' }, { name: 'Central', isActive: true, code: 'PH' }],
    );
    expect(problems).toEqual([]);
    expect(newAreas).toEqual([
      { name: 'EM-SABAH', code: null },
      { name: 'TR', code: 'TR' },
      { name: 'EM-SRW', code: null },
      { name: 'PH', code: null }, // PH is already another area's short code
    ]);
    expect(ok.map((r) => r.areaName)).toEqual(['EM-SABAH', 'EM-SABAH', 'TR', 'EM-SRW', 'PH']);
  });

  it('answers a postcode with its state, area and place names', () => {
    expect(postcodeAnswer('47100', [])).toBeNull();
    expect(postcodeAnswer('47100', [{ location: 'PUCHONG', state: 'Selangor', areaName: 'KL' }, { location: 'BANDAR PUCHONG JAYA', state: 'Selangor', areaName: 'KL' }])).toEqual({
      postcode: '47100', state: 'Selangor', area: 'KL', locations: ['BANDAR PUCHONG JAYA', 'PUCHONG'],
    });
  });

  it('checks a row typed on the page', () => {
    expect(rowErrors({ postcode: '47100', location: 'PUCHONG', state: 'Selangor', areaName: 'KL' }, areas, null)).toEqual([]);
    expect(rowErrors({ postcode: '47100', location: 'PUCHONG', state: 'Selangor', areaName: 'JH' }, areas, 'KL').map((e) => e.field)).toEqual(['areaName']);
    expect(rowErrors({ postcode: 'x', location: '', state: 'Nowhere', areaName: 'ZZ' }, areas, null).map((e) => e.field)).toEqual(['postcode', 'location', 'state', 'areaName']);
  });
});
