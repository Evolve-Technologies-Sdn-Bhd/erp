import { dec } from '../../platform/http/decimal';
import { byMonth, monthBefore, monthDates, sum, Tally, winRate } from './chart.rules';

describe('sales home chart rules', () => {
  it('adds values up by key, largest first, keeping the first label', () => {
    const t = new Tally();
    t.add('AR', 'Aina Rahman', dec('100.10'));
    t.add('FO', 'Faizal Omar', '250');
    t.add('AR', 'Aina R.', 200);
    expect(t.ranked().map((r) => [r.key, r.label, r.value.toFixed(2), r.count])).toEqual([
      ['AR', 'Aina Rahman', '300.10', 2],
      ['FO', 'Faizal Omar', '250.00', 1],
    ]);
    expect(t.ranked(1)).toHaveLength(1);
  });

  it('sums by month in the order given, leaving out other months', () => {
    const rows = [
      { docDate: new Date('2026-09-03T00:00:00Z'), value: dec('10.50') },
      { docDate: new Date('2026-09-30T00:00:00Z'), value: dec('4.50') },
      { docDate: new Date('2026-07-01T00:00:00Z'), value: dec(7) },
      { docDate: new Date('2026-05-31T00:00:00Z'), value: dec(99) },
    ];
    expect(byMonth(rows, ['2026-07', '2026-08', '2026-09']).map((v) => v.toFixed(2))).toEqual(['7.00', '0.00', '15.00']);
    expect(sum([dec('0.10'), dec('0.20')]).toFixed(2)).toBe('0.30');
  });

  it('works out the month before and a month\'s first and last day', () => {
    expect(monthBefore('2026-01')).toBe('2025-12');
    expect(monthBefore('2026-11')).toBe('2026-10');
    expect(monthDates('2026-02')).toEqual({ from: new Date('2026-02-01T00:00:00Z'), to: new Date('2026-02-28T00:00:00Z') });
  });

  it('counts won against the quotations decided, not those still open', () => {
    expect(winRate({ WON: 6, OPEN: 4, EXPIRED: 1, LOST: 3 })).toBe(60);
    expect(winRate({ WON: 0, OPEN: 4, EXPIRED: 0, LOST: 0 })).toBeNull();
  });
});
