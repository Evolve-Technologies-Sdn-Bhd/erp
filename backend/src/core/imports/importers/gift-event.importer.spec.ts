import { amountBasisCell, appliesToCell, giftByCell, packagesCell } from './gift-event.importer';

describe('gift event import cells (8 Dec 2026)', () => {
  it('reads Gives', () => {
    expect([giftByCell(''), giftByCell('Order amount'), giftByCell('amount'), giftByCell('Each package set'), giftByCell('Package'), giftByCell('maybe')]).toEqual([null, 'ORDER_AMOUNT', 'ORDER_AMOUNT', 'PACKAGE', 'PACKAGE', undefined]);
  });

  it('reads For', () => {
    expect([appliesToCell(''), appliesToCell('Fair'), appliesToCell('Fair orders'), appliesToCell('Other'), appliesToCell('Not Fair'), appliesToCell('Non-fair'), appliesToCell('All orders'), appliesToCell('x')]).toEqual([null, 'FAIR', 'FAIR', 'OTHER', 'OTHER', 'OTHER', 'ALL', undefined]);
  });

  it('reads Amount is', () => {
    expect([amountBasisCell(''), amountBasisCell('Before tax'), amountBasisCell('Excl. tax'), amountBasisCell('With tax'), amountBasisCell('incl tax'), amountBasisCell('?')]).toEqual([null, 'BEFORE_TAX', 'BEFORE_TAX', 'WITH_TAX', 'WITH_TAX', undefined]);
  });

  it('reads Packages as before', () => {
    expect(packagesCell('All')).toEqual({ all: true, codes: [] });
    expect(packagesCell('1. pk-a\n2. PK-B')).toEqual({ all: false, codes: ['PK-A', 'PK-B'] });
  });
});
