import { winRate } from './chart.rules';

describe('sales home chart rules', () => {
  it('counts won against the quotations decided, not those still open', () => {
    expect(winRate({ WON: 6, OPEN: 4, EXPIRED: 1, LOST: 3 })).toBe(60);
    expect(winRate({ WON: 0, OPEN: 4, EXPIRED: 0, LOST: 0 })).toBeNull();
  });
});
