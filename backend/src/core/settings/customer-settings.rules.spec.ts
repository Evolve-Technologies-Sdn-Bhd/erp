import {
  customerSettingsChanges,
  customerSettingsErrors,
  malaysianPhone,
  malaysianPhoneError,
  newCustomerNeedsCredit,
  readCustomerSettings,
  settleCustomer,
  STANDARD_SETTINGS,
  type CustomerSettings,
} from './customer-settings.rules';

const fieldSales: CustomerSettings = { namesInCapitals: true, malaysianPhones: true, simpleCredit: true, areaNotBranch: true, postcodeRequired: true, newCreditTermDays: 7, newCreditLimit: '10000.00' };
const input = { name: 'Chong Chee Han', phone: '011-2345 6789', branchCode: 'HQ', priceListCode: '', overdueLimit: '500.00', creditScope: 'BRANCH', defaultAgentCode: 'AGENT2' };
const ctx = { before: null, agentCode: 'AGENT2', agentBranch: 'KDM', ownBranch: 'HQ', companyPriceList: 'STD' };

describe('Customer Settings (C18)', () => {
  it('reads a missing or broken row as the standard settings, all off', () => {
    expect(readCustomerSettings(null)).toEqual(STANDARD_SETTINGS);
    expect(readCustomerSettings({ namesInCapitals: 'yes', newCreditTermDays: -1, newCreditLimit: 'lots' })).toEqual(STANDARD_SETTINGS);
    expect(readCustomerSettings({ ...fieldSales, newCreditLimit: '10000' })).toEqual(fieldSales);
  });

  it('takes only a credit term on the list and a limit of 0 or more', () => {
    expect(customerSettingsErrors(fieldSales, [0, 7, 30])).toEqual([]);
    expect(customerSettingsErrors(fieldSales, [0, 30]).map((e) => e.field)).toEqual(['newCreditTermDays']);
  });

  it('says what changed, for the activity line', () => {
    expect(customerSettingsChanges(STANDARD_SETTINGS, { ...STANDARD_SETTINGS, namesInCapitals: true, newCreditLimit: '10000.00' })).toEqual([
      'Names in capitals off → on',
      'New customers: credit limit (none) → 10000.00',
    ]);
  });

  it('keeps a Malaysian phone as +60 and its digits, however it is typed', () => {
    for (const typed of ['011-2345 6789', '6011 2345 6789', '+60 11-2345 6789', '1123456789']) expect(malaysianPhone(typed)).toBe('+601123456789');
    expect(malaysianPhone('')).toBeNull();
    expect(malaysianPhoneError('+601123456789')).toBeNull();
    expect(malaysianPhoneError('+6012345')).toMatch(/8 to 10 digits/);
  });

  it('leaves a customer as it is with every setting off', () => {
    expect(settleCustomer(input, STANDARD_SETTINGS, ctx)).toEqual(input);
  });

  it('on a new customer: capitals, +60, no overdue or credit-checked, the company price list, the agent branch', () => {
    expect(settleCustomer(input, fieldSales, ctx)).toEqual({
      ...input, name: 'CHONG CHEE HAN', phone: '+601123456789', overdueLimit: null, creditScope: null, priceListCode: 'STD', branchCode: 'KDM',
    });
  });

  it('on an existing customer: keeps its hidden credit fields and price list, and its branch unless the agent changes', () => {
    const before = { ...input, name: 'CHONG CHEE HAN', priceListCode: 'VIP', overdueLimit: '800.00', creditScope: 'GROUP', branchCode: 'PNG', defaultAgentCode: 'AGENT2' };
    expect(settleCustomer(input, fieldSales, { ...ctx, before })).toMatchObject({ overdueLimit: '800.00', creditScope: 'GROUP', priceListCode: 'VIP', branchCode: 'PNG' });
    expect(settleCustomer({ ...input, defaultAgentCode: 'AGENT3' }, fieldSales, { ...ctx, before, agentCode: 'AGENT3', agentBranch: 'MLK' }).branchCode).toBe('MLK');
    // No agent: the branch of whoever saves.
    expect(settleCustomer({ ...input, defaultAgentCode: null }, fieldSales, { ...ctx, agentCode: null, agentBranch: null }).branchCode).toBe('HQ');
  });

  it('needs the credit permission on a new customer only for a limit that is not the company default', () => {
    expect(newCustomerNeedsCredit({ creditLimit: '10000', overdueLimit: null, creditScope: null }, fieldSales)).toBe(false);
    expect(newCustomerNeedsCredit({ creditLimit: '20000', overdueLimit: null, creditScope: null }, fieldSales)).toBe(true);
    expect(newCustomerNeedsCredit({ creditLimit: null, overdueLimit: null, creditScope: null }, fieldSales)).toBe(false);
    expect(newCustomerNeedsCredit({ creditLimit: '10000', overdueLimit: null, creditScope: null }, STANDARD_SETTINGS)).toBe(true);
  });
});
