import { periodErrors, secondDateErrors } from './field-order.rules';

describe('morning or afternoon for a preferred date (3 Dec 2026)', () => {
  const base = { installOption: 'INSTALLATION', date1: '2026-12-10', period1: null, date2: '2026-12-11', period2: null };
  it('goes with its date, for an installation only', () => {
    expect(periodErrors({ ...base, period1: 'MORNING', period2: 'AFTERNOON' })).toEqual([]);
    expect(periodErrors({ ...base, date1: null, period1: 'MORNING' })).toEqual([{ field: 'installPeriod', message: 'Pick the preferred date before morning or afternoon.' }]);
    expect(periodErrors({ ...base, date2: null, period2: 'AFTERNOON' })).toEqual([{ field: 'installPeriod2', message: 'Pick the second preferred date before morning or afternoon.' }]);
    expect(periodErrors({ ...base, installOption: 'DELIVERY', period1: 'MORNING' })).toEqual([{ field: 'installPeriod', message: 'Morning or afternoon is only for an installation.' }]);
  });
  it('leaves the second date rules as they were', () => {
    expect(secondDateErrors({ installOption: 'INSTALLATION', date1: '2026-12-10', date2: '2026-12-10', docDate: '2026-12-03' })[0]?.field).toBe('installDate2');
  });
});
