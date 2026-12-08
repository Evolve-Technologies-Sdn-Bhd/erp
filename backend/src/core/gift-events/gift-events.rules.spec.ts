import { amountText, eventErrors } from './gift-events.rules';

describe('gift event dates (7 Dec 2026: Start, End and Valid)', () => {
  const base = { runsFrom: '2026-12-03', runsUntil: '2026-12-06', allPackages: true, packageCount: 0, giftCount: 1 };

  it('takes a valid date on or after the last day, or none', () => {
    expect(eventErrors({ ...base, validUntil: '2026-12-10' })).toEqual([]);
    expect(eventErrors({ ...base, validUntil: '2026-12-06' })).toEqual([]);
    expect(eventErrors({ ...base, validUntil: null })).toEqual([]);
    expect(eventErrors(base)).toEqual([]);
  });

  it('refuses a valid date before the last day', () => {
    expect(eventErrors({ ...base, validUntil: '2026-12-05' })).toEqual([{ field: 'validUntil', message: 'Valid until cannot be before Runs until.' }]);
    expect(eventErrors({ ...base, runsUntil: null, validUntil: '2026-12-01' })).toEqual([{ field: 'validUntil', message: 'Valid until cannot be before Runs from.' }]);
  });
});

describe('how an event gives and for which orders (8 Dec 2026)', () => {
  const base = { runsFrom: '2026-12-01', runsUntil: '2026-12-31', allPackages: true, packageCount: 0, giftCount: 1 };

  it('needs the amount and its basis to give on the order amount', () => {
    expect(eventErrors({ ...base, giftBy: 'ORDER_AMOUNT', appliesTo: 'ALL', minAmount: '10000.00', amountBasis: 'BEFORE_TAX' })).toEqual([]);
    expect(eventErrors({ ...base, giftBy: 'ORDER_AMOUNT', appliesTo: 'ALL', minAmount: null, amountBasis: null }).map((e) => e.field)).toEqual(['minAmount', 'amountBasis']);
    expect(eventErrors({ ...base, giftBy: 'ORDER_AMOUNT', appliesTo: 'ALL', minAmount: '0.00', amountBasis: 'WITH_TAX' }).map((e) => e.field)).toEqual(['minAmount']);
  });

  it('keeps a valid date for fairs only: given with each package set on Fair orders', () => {
    expect(eventErrors({ ...base, giftBy: 'PACKAGE', appliesTo: 'FAIR', validUntil: '2027-01-05' })).toEqual([]);
    const msg = [{ field: 'validUntil', message: 'Valid until is only for fairs: events given with each package set on Fair orders. Leave it empty.' }];
    expect(eventErrors({ ...base, giftBy: 'PACKAGE', appliesTo: 'ALL', validUntil: '2027-01-05' })).toEqual(msg);
    expect(eventErrors({ ...base, giftBy: 'ORDER_AMOUNT', appliesTo: 'FAIR', minAmount: '1.00', amountBasis: 'BEFORE_TAX', validUntil: '2027-01-05' })).toEqual(msg);
  });

  it('says what counts when only some packages do', () => {
    expect(eventErrors({ ...base, allPackages: false, giftBy: 'ORDER_AMOUNT', appliesTo: 'ALL', minAmount: '1.00', amountBasis: 'BEFORE_TAX' })).toEqual([
      { field: 'packageCodes', message: 'Pick the packages whose amount counts, or choose All packages to count the whole order.' },
    ]);
  });

  it('words the amount', () => {
    expect(amountText({ giftBy: 'ORDER_AMOUNT', minAmount: '10000.00', amountBasis: 'WITH_TAX' })).toBe('RM 10,000.00 or more, with tax');
    expect(amountText({ giftBy: 'PACKAGE', minAmount: null, amountBasis: null })).toBeNull();
  });
});
