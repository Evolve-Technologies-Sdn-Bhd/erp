import { fairDates, fairLabel, fairRefusal, pickFair } from './fair.rules';

const open = [
  { code: 'FAIR-BJ', name: 'STADIUM BUKIT JALIL', runsFrom: '2026-12-03', runsUntil: '2026-12-06' },
  { code: 'FAIR-JB', name: 'JB MID VALLEY', runsFrom: '2026-12-03', runsUntil: '2026-12-06' },
];

describe('fairs on the order (7 Dec 2026)', () => {
  it('shows a fair with its dates', () => {
    expect(fairDates('2026-12-03', '2026-12-06')).toBe('3 – 6 Dec 2026');
    expect(fairDates('2026-11-28', '2026-12-02')).toBe('28 Nov – 2 Dec 2026');
    expect(fairDates('2026-12-30', '2027-01-02')).toBe('30 Dec 2026 – 2 Jan 2027');
    expect(fairDates('2026-12-03', null)).toBe('3 Dec 2026');
    expect(fairDates('2026-09-25', '2026-09-27')).toBe('25 – 27 Sep 2026');
    expect(fairLabel(open[0]!)).toBe('STADIUM BUKIT JALIL · 3 – 6 Dec 2026');
  });

  it('picks an open fair, keeps the current one, and clears it on empty', () => {
    expect(pickFair(true, 'fair-jb', null, open, '2026-12-07')).toEqual({ fair: { code: 'FAIR-JB', name: 'JB MID VALLEY · 3 – 6 Dec 2026' }, error: null });
    const kept = { code: 'FAIR-OLD', name: 'OLD FAIR · 1 – 2 Nov 2026' };
    expect(pickFair(true, undefined, kept, open, '2026-12-07')).toEqual({ fair: kept, error: null });
    expect(pickFair(true, 'FAIR-OLD', kept, open, '2026-12-07')).toEqual({ fair: kept, error: null });
    expect(pickFair(true, '', kept, open, '2026-12-07')).toEqual({ fair: null, error: null });
  });

  it('refuses a fair that is not open, or on a type that does not ask', () => {
    expect(pickFair(true, 'FAIR-X', null, open, '2026-12-07').error).toBe('FAIR-X is not a fair open for orders dated 2026-12-07. Pick one from the list.');
    expect(pickFair(false, 'FAIR-BJ', null, open, '2026-12-07').error).toMatch(/does not ask for a fair/);
    expect(pickFair(false, undefined, { code: 'FAIR-BJ', name: 'x' }, open, '2026-12-07')).toEqual({ fair: null, error: null });
  });

  it('needs the fair to release when the type asks', () => {
    expect(fairRefusal(true, null)).toBe('Pick the fair this order was sold at.');
    expect(fairRefusal(true, 'FAIR-BJ')).toBeNull();
    expect(fairRefusal(false, null)).toBeNull();
  });
});
