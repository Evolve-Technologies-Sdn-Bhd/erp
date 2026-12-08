import { Prisma } from '@prisma/client';
import type { MdGiftEvent } from '../../master-data/master-data.port';
import { amountBase, amountEventsFor, amountGifts, declinedAmountGifts, eventForOrder, nextGiftText, packageEventsFor, type OrderKind } from './gift-event.rules';

const ev = (code: string, over: Partial<MdGiftEvent> = {}): MdGiftEvent => ({
  code, name: code, runsFrom: '2026-09-01', runsUntil: '2026-12-31', validUntil: null, allPackages: true, packageCodes: [],
  gifts: [{ itemCode: 'GIFT-1', qty: '1.0000', uomCode: 'PCS' }], giftBy: 'PACKAGE', minAmount: null, amountBasis: null, appliesTo: 'FAIR', ...over,
});
const fairOrder = (fairCode: string | null): OrderKind => ({ fairTypes: true, isFair: true, fairCode });
const otherOrder: OrderKind = { fairTypes: true, isFair: false, fairCode: null };
const noFairs: OrderKind = { fairTypes: false, isFair: false, fairCode: null };
const D = (v: string) => new Prisma.Decimal(v);

describe('which orders an event is for', () => {
  it('Fair events on Fair orders, other events on the others, all-orders events everywhere', () => {
    expect(eventForOrder({ appliesTo: 'FAIR' }, fairOrder('F')) && !eventForOrder({ appliesTo: 'FAIR' }, otherOrder)).toBe(true);
    expect(eventForOrder({ appliesTo: 'OTHER' }, otherOrder) && !eventForOrder({ appliesTo: 'OTHER' }, fairOrder('F'))).toBe(true);
    expect(eventForOrder({ appliesTo: 'ALL' }, otherOrder) && eventForOrder({ appliesTo: 'ALL' }, fairOrder(null))).toBe(true);
  });

  it('a company with no Fair sales type gives every event on every order, as before', () => {
    for (const appliesTo of ['FAIR', 'OTHER', 'ALL'] as const) expect(eventForOrder({ appliesTo }, noFairs)).toBe(true);
  });
});

describe('package events', () => {
  const jb = ev('FAIR-JB');
  const bj = ev('FAIR-BJ', { runsUntil: '2026-09-27', validUntil: '2026-10-05' });
  const promo = ev('PROMO', { appliesTo: 'ALL' });
  const roadshow = ev('ROAD', { appliesTo: 'OTHER' });
  const amount = ev('BIG', { giftBy: 'ORDER_AMOUNT', minAmount: '10000.00', amountBasis: 'BEFORE_TAX', appliesTo: 'ALL' });

  it('gives a Fair order only the fair it was sold at, plus the all-orders events', () => {
    const codes = packageEventsFor(fairOrder('FAIR-JB'), [jb, promo, roadshow, amount], [jb, bj]).map((e) => e.code);
    expect(codes).toEqual(['FAIR-JB', 'PROMO']);
  });

  it('keeps giving a fair after its last day, until its valid date (the fairs open on the order date)', () => {
    // On 29 Sep FAIR-BJ no longer runs (ended 27 Sep) but is still open until 5 Oct.
    expect(packageEventsFor(fairOrder('FAIR-BJ'), [jb, promo], [jb, bj]).map((e) => e.code)).toEqual(['FAIR-BJ', 'PROMO']);
  });

  it('gives a Fair order with no fair picked yet only the all-orders events', () => {
    expect(packageEventsFor(fairOrder(null), [jb, promo], [jb]).map((e) => e.code)).toEqual(['PROMO']);
  });

  it('gives the other orders their own and all-orders events, never a fair', () => {
    expect(packageEventsFor(otherOrder, [jb, promo, roadshow, amount], [jb]).map((e) => e.code)).toEqual(['PROMO', 'ROAD']);
  });

  it('without Fair types gives every running package event', () => {
    expect(packageEventsFor(noFairs, [jb, promo, roadshow, amount], []).map((e) => e.code)).toEqual(['FAIR-JB', 'PROMO', 'ROAD']);
  });
});

describe('gifts on the order amount', () => {
  const lines = [
    { amount: '9000.00', taxAmount: '900.00', packageCode: 'PK-A' },
    { amount: '1500.00', taxAmount: '150.00', packageCode: null },
    { amount: '0.00', taxAmount: '0.00', packageCode: 'PK-A' },
  ];
  const voucher = [{ amount: '600.00', taxAmount: '60.00', packageCode: null }];

  it('counts the whole order after its vouchers: before tax the lines, with tax the total', () => {
    expect(amountBase({ allPackages: true, packageCodes: [], amountBasis: 'BEFORE_TAX' }, lines, voucher, '9890.00').toFixed(2)).toBe('9900.00');
    expect(amountBase({ allPackages: true, packageCodes: [], amountBasis: 'WITH_TAX' }, lines, voucher, '10890.00').toFixed(2)).toBe('10890.00');
  });

  it('counts only the packages named, less the vouchers taken off them', () => {
    const pkgVoucher = [{ amount: '100.00', taxAmount: '10.00', packageCode: 'PK-A' }, ...voucher];
    expect(amountBase({ allPackages: false, packageCodes: ['PK-A'], amountBasis: 'BEFORE_TAX' }, lines, pkgVoucher, '0').toFixed(2)).toBe('8900.00');
    expect(amountBase({ allPackages: false, packageCodes: ['PK-A'], amountBasis: 'WITH_TAX' }, lines, pkgVoucher, '0').toFixed(2)).toBe('9790.00');
  });

  const e5 = ev('E5', { giftBy: 'ORDER_AMOUNT', minAmount: '5000.00', amountBasis: 'BEFORE_TAX', appliesTo: 'ALL' });
  const e10 = ev('E10', { giftBy: 'ORDER_AMOUNT', minAmount: '10000.00', amountBasis: 'BEFORE_TAX', appliesTo: 'ALL' });
  const e10b = ev('E10B', { giftBy: 'ORDER_AMOUNT', minAmount: '10000.00', amountBasis: 'BEFORE_TAX', appliesTo: 'ALL' });
  const e20 = ev('E20', { giftBy: 'ORDER_AMOUNT', minAmount: '20000.00', amountBasis: 'BEFORE_TAX', appliesTo: 'ALL' });

  it('gives only the highest amount reached, exactly at the amount too, and names the next one up', () => {
    const at = (v: string) => amountGifts([e5, e10, e20], () => D(v));
    expect(at('4999.99')).toMatchObject({ reached: [], next: { event: { code: 'E5' } } });
    expect(at('4999.99').next!.shortBy.toFixed(2)).toBe('0.01');
    expect(at('5000.00').reached.map((e) => e.code)).toEqual(['E5']);
    const ten = at('12000.00');
    expect(ten.reached.map((e) => e.code)).toEqual(['E10']);
    expect(ten.next!.event.code).toBe('E20');
    expect(ten.next!.shortBy.toFixed(2)).toBe('8000.00');
    expect(at('25000.00')).toMatchObject({ reached: [{ code: 'E20' }], next: null });
  });

  it('gives both of two events with the same amount', () => {
    expect(amountGifts([e10, e10b], () => D('10000')).reached.map((e) => e.code)).toEqual(['E10', 'E10B']);
  });

  it('takes only amount events for the order', () => {
    const fairOnly = ev('FAIR10', { giftBy: 'ORDER_AMOUNT', minAmount: '10000.00', amountBasis: 'BEFORE_TAX', appliesTo: 'FAIR' });
    expect(amountEventsFor(otherOrder, [e10, fairOnly, ev('PKG', { appliesTo: 'ALL' })]).map((e) => e.code)).toEqual(['E10']);
    expect(amountEventsFor(fairOrder('X'), [e10, fairOnly]).map((e) => e.code)).toEqual(['E10', 'FAIR10']);
  });

  it('declines only a gift the order gets, and needs a reason', () => {
    const r = declinedAmountGifts([{ code: 'e10', reason: ' Has one already ' }, { code: 'E20', reason: 'x' }, { code: 'E10', reason: 'twice' }], [e10]);
    expect(r).toEqual({ declined: [{ code: 'E10', name: 'E10', reason: 'Has one already' }], errors: [] });
    expect(declinedAmountGifts([{ code: 'E10', reason: '  ' }], [e10]).errors).toEqual([{ field: 'declinedEvents', message: 'Say why the customer does not take the E10 gift.' }]);
  });

  it('words the next gift for the salesperson', () => {
    expect(nextGiftText({ event: { ...e10, name: 'HYD BOOST' }, shortBy: D('1234.5') })).toBe('Add RM 1,234.50 more for HYD BOOST (RM 10,000.00 or more, before tax).');
    expect(nextGiftText({ event: { ...e10, allPackages: false, packageCodes: ['PK-A'], amountBasis: 'WITH_TAX' }, shortBy: D('10') })).toBe('Add RM 10.00 more of PK-A for E10 (RM 10,000.00 or more, with tax).');
    expect(nextGiftText(null)).toBeNull();
  });
});
