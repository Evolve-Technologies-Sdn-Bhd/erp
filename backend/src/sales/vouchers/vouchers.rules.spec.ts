import { dec } from '../../platform/http/decimal';
import { addCopiedPackage, cannotUse, fromList, namesPackage, joinList, limitRefusal, listOf, usesText, voucherErrors, voucherStatus, type ListedVoucher, type OrderFacts, type VoucherFields } from './vouchers.rules';

const fields = (over: Partial<VoucherFields> = {}): VoucherFields => ({
  voucherNo: 'CV-50', description: 'Cash voucher RM 50', amount: '50.00', validFrom: '2026-10-01', validUntil: '2026-10-31', maxUses: 2,
  kind: 'VOUCHER', areaCodes: null, branchCodes: null, packageCodes: null, ...over,
});
const listed: ListedVoucher = {
  voucherNo: 'CV-50', description: 'Cash voucher RM 50', amount: dec('50'), validFrom: '2026-10-01', validUntil: '2026-10-31', maxUses: 2, uses: 0,
  kind: 'VOUCHER', areaCodes: null, branchCodes: null, packageCodes: null,
};
const order: OrderFacts = { areaCode: 'KL', branchCode: 'HQ', packageCodes: ['OC4@2Y@ALL-IN'] };

describe('the voucher list', () => {
  it('says where a voucher stands on a day', () => {
    const v = { validFrom: '2026-10-01', validUntil: '2026-10-31', maxUses: 2 };
    expect(['2026-09-30', '2026-10-01', '2026-10-31', '2026-11-01'].map((d) => voucherStatus(v, 0, d))).toEqual(['SCHEDULED', 'RUNNING', 'RUNNING', 'ENDED']);
    expect(voucherStatus(v, 2, '2026-10-05')).toBe('USED_UP');
    expect(voucherStatus({ ...v, validUntil: null, maxUses: null }, 900, '2030-01-01')).toBe('RUNNING');
  });

  it('checks what a voucher needs', () => {
    expect(voucherErrors(fields())).toEqual([]);
    expect(voucherErrors(fields({ maxUses: null, validUntil: null }))).toEqual([]);
    expect(voucherErrors(fields({ voucherNo: ' ', description: ' ', amount: '0', validUntil: '2026-09-01', maxUses: 0 })).map((e) => e.field)).toEqual(['voucherNo', 'description', 'amount', 'validUntil', 'maxUses']);
  });

  it('keeps the number and amount of a voucher orders use', () => {
    const used = { uses: 2, voucherNo: 'CV-50', amount: '50.0000' };
    expect(voucherErrors(fields({ validUntil: '2026-12-31', maxUses: 5 }), used)).toEqual([]);
    expect(voucherErrors(fields({ voucherNo: 'CV-51', amount: '60', maxUses: 1 }), used).map((e) => e.message)).toEqual([
      '2 orders use it: its number stays.', '2 orders use it: its amount stays. End it and add a new voucher.', '2 orders use it already.',
    ]);
  });

  it('says why an order cannot take one', () => {
    expect(cannotUse('CV-50', null, '2026-10-05')).toBe('CV-50 is not on the voucher list. Pick one from the list.');
    expect(cannotUse('CV-50', listed, '2026-09-30')).toBe('CV-50 starts on 2026-10-01.');
    expect(cannotUse('CV-50', listed, '2026-11-01')).toBe('CV-50 ended on 2026-10-31.');
    expect(cannotUse('CV-50', { ...listed, uses: 2 }, '2026-10-05')).toBe('CV-50 is used up: 2 of 2 orders.');
    expect(cannotUse('CV-50', listed, '2026-10-05')).toBeNull();
    expect([usesText(2, 50), usesText(2, null)]).toEqual(['2 of 50', '2']);
  });

  it('takes the name and amount from the list, not from what was typed', () => {
    expect(fromList([{ voucherNo: 'cv-50', amount: '999', description: 'Mine', taxCode: 'SST10' }], [listed], [], '2026-10-05', order)).toEqual({
      vouchers: [{ voucherNo: 'CV-50', kind: 'VOUCHER', amount: dec('50'), description: 'Cash voucher RM 50', taxCode: 'SST10', packageCode: null }], errors: [],
    });
    expect(fromList([{ voucherNo: 'X-1', amount: '10' }], [listed], [], '2026-10-05', order).errors).toEqual([{ field: 'vouchers[0].voucherNo', message: 'X-1 is not on the voucher list. Pick one from the list.' }]);
  });

  it('keeps one the order already has, even when it has ended', () => {
    const kept = [{ voucherNo: 'OLD-1', amount: '30.00', description: 'Old voucher' }];
    expect(fromList([{ voucherNo: 'OLD-1', amount: '999' }], [listed], kept, '2026-12-01', order)).toEqual({
      vouchers: [{ voucherNo: 'OLD-1', kind: 'VOUCHER', amount: '30.00', description: 'Old voucher', packageCode: null }], errors: [],
    });
  });
});

describe('voucher limits and cash rebates (3 Dec 2026)', () => {
  it('keeps limits as comma lists, empty for none', () => {
    expect(listOf('KL, JH')).toEqual(['KL', 'JH']);
    expect(listOf('')).toBeNull();
    expect(joinList(['KL', 'JH', 'KL'])).toBe('KL,JH');
    expect(joinList([])).toBeNull();
  });

  it('needs the areas or branches ticked, and a cash rebate its packages', () => {
    expect(voucherErrors(fields({ areaCodes: [], branchCodes: [] })).map((e) => e.field)).toEqual(['areaCodes', 'branchCodes']);
    expect(voucherErrors(fields({ kind: 'REBATE', packageCodes: null })).map((e) => e.message)).toEqual(['Pick the packages the cash rebate is for.']);
    expect(voucherErrors(fields({ kind: 'REBATE', packageCodes: ['OC4@2Y@ALL-IN'] }))).toEqual([]);
  });

  it('takes an order that matches every limit set, area and branch both', () => {
    const limits = { areaCodes: ['KL', 'JH'], branchCodes: ['HQ'], packageCodes: null };
    expect(limitRefusal('EV-50', limits, order)).toBeNull();
    expect(limitRefusal('EV-50', limits, { ...order, areaCode: 'PN' })).toBe('EV-50 is only for KL, JH; this order is in PN.');
    expect(limitRefusal('EV-50', limits, { ...order, areaCode: null })).toBe('EV-50 is only for KL, JH. Pick the order\'s delivery area first.');
    expect(limitRefusal('EV-50', limits, { ...order, branchCode: 'CHM' })).toBe('EV-50 is only for HQ; this order is from CHM.');
    expect(limitRefusal('EV-50', { areaCodes: null, branchCodes: null, packageCodes: ['SET@2Y'] }, order)).toBe('EV-50 is only with SET@2Y. Add one of them first.');
  });

  it('puts a package voucher on the package, once per use, and counts each use', () => {
    const pkg: ListedVoucher = { ...listed, voucherNo: 'PV-50', packageCodes: ['OC4@2Y@ALL-IN'], maxUses: 3, uses: 2 };
    expect(fromList([{ voucherNo: 'PV-50', amount: '0' }, { voucherNo: 'PV-50', amount: '0' }], [{ ...pkg, uses: 0 }], [], '2026-10-05', order).vouchers.map((v) => (v as { packageCode?: string | null }).packageCode)).toEqual(['OC4@2Y@ALL-IN', 'OC4@2Y@ALL-IN']);
    const asked: { voucherNo: string; amount: string; packageCode?: string | null }[] = [{ voucherNo: 'PV-50', amount: '0' }, { voucherNo: 'PV-50', amount: '0' }];
    const two = fromList(asked, [pkg], [], '2026-10-05', order);
    // Two uses left of three? One: the first goes on the package, the second is refused as used up.
    expect(two.vouchers[0]?.packageCode).toBe('OC4@2Y@ALL-IN');
    expect(two.errors).toEqual([{ field: 'vouchers[1].voucherNo', message: 'PV-50 is used up: 3 of 3 orders.' }]);
  });

  it('asks which package when more than one on the order takes it', () => {
    const pkg: ListedVoucher = { ...listed, voucherNo: 'PV-50', packageCodes: ['A', 'B'] };
    const both = { ...order, packageCodes: ['A', 'B'] };
    expect(fromList([{ voucherNo: 'PV-50', amount: '0' }], [pkg], [], '2026-10-05', both).errors).toEqual([{ field: 'vouchers[0].packageCode', message: 'Pick which package PV-50 comes off: A or B.' }]);
    expect(fromList([{ voucherNo: 'PV-50', amount: '0', packageCode: 'B' }], [pkg], [], '2026-10-05', both).vouchers[0]?.packageCode).toBe('B');
  });

  it('finds a cash rebate only on the rebate list', () => {
    const rebate: ListedVoucher = { ...listed, voucherNo: 'CR-100', amount: dec('100'), kind: 'REBATE', packageCodes: ['OC4@2Y@ALL-IN'] };
    expect(fromList([{ voucherNo: 'CR-100', amount: '0' }], [rebate], [], '2026-10-05', order).errors[0]?.message).toBe('CR-100 is not on the voucher list. Pick one from the list.');
    expect(fromList([{ voucherNo: 'CR-100', amount: '0', kind: 'REBATE' }], [rebate], [], '2026-10-05', order).vouchers).toEqual([
      { voucherNo: 'CR-100', kind: 'REBATE', amount: dec('100'), description: 'Cash voucher RM 50', packageCode: 'OC4@2Y@ALL-IN' },
    ]);
  });
});

describe('a duplicated package on a voucher (28 Dec 2026)', () => {
  const today = '2026-12-28';
  it('adds the copy next to the package it came from', () => {
    expect(addCopiedPackage({ packageCodes: 'PK-1,PK-9', validUntil: null }, 'PK-1', 'PK-1-2', today)).toEqual({ packageCodes: 'PK-1,PK-9,PK-1-2', note: null });
    expect(namesPackage('PK-10,PK-1', 'PK-1')).toBe(true);
    expect(namesPackage('PK-10', 'PK-1')).toBe(false);
  });

  it('changes nothing, and says why, when the voucher ended, no longer lists the package or already has the copy', () => {
    expect(addCopiedPackage({ packageCodes: 'PK-1', validUntil: '2026-12-27' }, 'PK-1', 'PK-1-2', today).note).toBe('it has ended');
    expect(addCopiedPackage({ packageCodes: 'PK-10', validUntil: null }, 'PK-1', 'PK-1-2', today).note).toBe('it no longer lists PK-1');
    expect(addCopiedPackage({ packageCodes: 'PK-1,PK-1-2', validUntil: null }, 'PK-1', 'PK-1-2', today).note).toBe('it already lists PK-1-2');
    expect(addCopiedPackage({ packageCodes: `PK-1,${'X'.repeat(990)}`, validUntil: null }, 'PK-1', 'PK-1-2', today).note).toBe('its package list is full');
  });
});
