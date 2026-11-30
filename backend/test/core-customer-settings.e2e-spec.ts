import { reseed, startApi, type Api } from './e2e-helpers';

interface Settings { namesInCapitals: boolean; malaysianPhones: boolean; simpleCredit: boolean; areaNotBranch: boolean; newCreditTermDays: number | null; newCreditLimit: string | null; version: number; allowedActions: string[] }
interface Customer { id: string; code: string; name: string; phone: string | null; branchCode: string; area: string | null; priceListCode: string; creditTermDays: number; creditLimit: string | null; overdueLimit: string | null; creditScope: string | null; version: number; activity: { message: string }[] }

/**
 * Customer Settings (C18, a client's customer slides, 30 Nov 2026) and item code prefixes per item group. With
 * everything off Core is unchanged (the other Core tests); here every setting is on.
 */
describe('Core: Customer Settings and item code prefixes (end to end)', () => {
  let api: Api;
  let settings: Settings;

  beforeAll(async () => {
    reseed();
    api = await startApi();
  }, 300_000);

  afterAll(async () => {
    await api?.close();
    reseed();
  }, 300_000);

  const customer = (body: Record<string, unknown>, user = 'ADM') => api.call<Customer & { errors?: { field: string; message: string }[] }>('POST', 'core/customers', user, body);
  const base = { category: null, area: 'Johor', defaultAgentCode: 'LWJ', billingAddress: '8 Jalan Sutera, 81200 Johor Bahru', deliveryAddress: '8 Jalan Sutera, 81200 Johor Bahru', taxMode: 'EXCLUSIVE', creditTermDays: 7, creditLimit: '10000' };

  it('starts with everything off, and only someone who keeps Core setup changes it', async () => {
    settings = await api.get<Settings>('core/settings/customers', 'AR');
    expect(settings).toMatchObject({ namesInCapitals: false, malaysianPhones: false, simpleCredit: false, areaNotBranch: false, newCreditTermDays: null, newCreditLimit: null, version: 0, allowedActions: [] });
    expect((await api.call('PUT', 'core/settings/customers', 'AR', { ...settings })).status).toBe(403);
  });

  it('takes a new-customer credit term only from the list, then saves every setting with an activity line', async () => {
    const on = { namesInCapitals: true, malaysianPhones: true, simpleCredit: true, areaNotBranch: true, newCreditTermDays: 7, newCreditLimit: '10000', version: 0 };
    expect(await api.call('PUT', 'core/settings/customers', 'ADM', on)).toMatchObject({ status: 400, body: { errors: [{ field: 'newCreditTermDays' }] } });
    expect((await api.call('POST', 'core/reference/credit-terms', 'ADM', { name: 'OPEN A/C 7 DAYS', days: 7 })).status).toBe(201);
    if (!(await api.prisma.mdmArea.findFirst({ where: { name: 'Johor' } }))) expect((await api.call('POST', 'core/reference/areas', 'ADM', { name: 'Johor' })).status).toBe(201);
    const saved = await api.call<Settings>('PUT', 'core/settings/customers', 'ADM', on);
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ namesInCapitals: true, newCreditTermDays: 7, newCreditLimit: '10000.00', version: 1, allowedActions: ['edit'] });
    const line = await api.prisma.sysActivity.findFirstOrThrow({ where: { docNo: 'customer_settings' }, orderBy: { createdAt: 'desc' } });
    expect(line.message).toContain('Names in capitals off → on');
    expect(line.message).toContain('New customers: credit limit (none) → 10000.00');
  });

  let made: Customer;

  it('keeps a new customer in capitals with a +60 phone, the company price list, no overdue limit, and the agent’s branch', async () => {
    const r = await customer({ ...base, name: 'Chong Chee Han', phone: '011-2345 6789', overdueLimit: '500', creditScope: 'BRANCH' });
    expect(r.status).toBe(201);
    made = r.body;
    // No branch or price list was sent: the branch is LWJ's (Penang), the price list the cash customer's.
    expect(made).toMatchObject({ name: 'CHONG CHEE HAN', phone: '+601123456789', branchCode: 'PNG', priceListCode: 'STD-2026', creditTermDays: 7, overdueLimit: null, creditScope: null });
    expect(Number(made.creditLimit)).toBe(10000);
  });

  it('names a phone already on file as soon as it is typed, however it is typed', async () => {
    const found = await api.call<{ items: { code: string; name: string; reasons: string[] }[] }>('POST', 'core/customers/check', 'ADM', { name: '', phone: '0112345 6789', address: null });
    expect(found.body.items.find((m) => m.code === made.code)).toMatchObject({ name: 'CHONG CHEE HAN', reasons: expect.arrayContaining(['PHONE']) });
    expect(await customer({ ...base, name: 'Someone Else', phone: '1123456789' })).toMatchObject({ status: 409, body: { code: 'SAME_CUSTOMER' } });
    expect(await customer({ ...base, name: 'Short Phone', phone: '12-34' })).toMatchObject({ status: 400, body: { errors: [{ field: 'phone' }] } });
  });

  it('moves the customer to the new agent’s branch when the agent changes, and keeps it otherwise', async () => {
    const body = { ...base, name: made.name, phone: made.phone, creditLimit: made.creditLimit, version: made.version };
    const same = await api.call<Customer>('PATCH', `core/customers/${made.id}`, 'ADM', { ...body, area: 'Johor', email: 'chong@example.com' });
    expect(same.body.branchCode).toBe('PNG');
    const moved = await api.call<Customer>('PATCH', `core/customers/${made.id}`, 'ADM', { ...body, email: 'chong@example.com', defaultAgentCode: 'AR', version: same.body.version });
    expect(moved.body.branchCode).toBe('HQ');
  });

  it('lists customers by area', async () => {
    const list = await api.get<{ items: { code: string }[] }>('core/customers?area=Johor');
    expect(list.items.map((c) => c.code)).toContain(made.code);
    expect((await api.get<{ items: unknown[] }>('core/customers?area=Nowhere')).items).toHaveLength(0);
  });

  it('gives a customer a salesperson adds on an order the company’s new-customer credit', async () => {
    expect((await api.call('PUT', 'sales/settings/sales-flow', 'ADM', { useEnquiries: true, officeDraftsQuotations: true, askInstallation: false, agentsAddCustomers: true })).status).toBe(200);
    const r = await api.call<{ code: string; creditTermDays: number; creditLimit: string | null }>('POST', 'sales/customers', 'AR', { name: 'Tan Mei Ling', phone: '012-777 8888', address: '12 Jalan Mawar, 81200 Johor Bahru' });
    expect(r.status).toBe(201);
    const row = await api.prisma.mdmCustomer.findFirstOrThrow({ where: { code: r.body.code } });
    expect(row).toMatchObject({ name: 'TAN MEI LING', phone: '+60127778888', creditTermDays: 7, branchCode: 'HQ' });
    expect(row.creditLimit?.toNumber()).toBe(10000);
  });

  it('starts a new item’s code with its group’s prefix', async () => {
    const groups = await api.get<{ lists: { 'item-groups': { id: string; name: string; version: number; codePrefix: string | null }[] } }>('core/reference');
    const group = groups.lists['item-groups'][0]!;
    expect(await api.call('PATCH', `core/reference/item-groups/${group.id}`, 'ADM', { name: group.name, codePrefix: 'od uf', isActive: true, version: group.version })).toMatchObject({ status: 400 });
    const saved = await api.call<{ lists: { 'item-groups': { name: string; codePrefix: string | null }[] } }>('PATCH', `core/reference/item-groups/${group.id}`, 'ADM', { name: group.name, codePrefix: 'od-fl', isActive: true, version: group.version });
    expect(saved.body.lists['item-groups'].find((g) => g.name === group.name)?.codePrefix).toBe('OD-FL');
    const form = await api.get<{ itemGroupPrefixes: Record<string, string> }>('core/lookups/item-form');
    expect(form.itemGroupPrefixes[group.name]).toBe('OD-FL');
  });
});
