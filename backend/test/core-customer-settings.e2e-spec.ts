import { reseed, startApi, type Api } from './e2e-helpers';

interface Settings { namesInCapitals: boolean; malaysianPhones: boolean; simpleCredit: boolean; areaNotBranch: boolean; newCreditTermDays: number | null; newCreditLimit: string | null; version: number; allowedActions: string[] }
interface Customer { id: string; code: string; name: string; phone: string | null; branchCode: string; area: string | null; priceListCode: string; creditTermDays: number; creditLimit: string | null; overdueLimit: string | null; creditScope: string | null; version: number; activity: { message: string }[] }

/**
 * Customer Settings (C18, a client's customer slides, 30 Nov 2026), area codes and salesman groups (3 Dec 2026). With
 * everything off Core is unchanged (the other Core tests); here every setting is on.
 */
describe('Core: Customer Settings, area codes and salesman groups (end to end)', () => {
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
    if (!(await api.prisma.mdmArea.findFirst({ where: { name: 'Johor' } }))) expect((await api.call('POST', 'core/reference/areas', 'ADM', { name: 'Johor', code: 'JH' })).status).toBe(201);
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
    const typed = { name: 'Tan Mei Ling', phone: '012-777 8888', address: '12 Jalan Mawar, 81200 Johor Bahru' };
    // Customers by area (4 Dec 2026): the salesperson picks the customer's area, next to the field when missing.
    expect(await api.get<{ customerRequired: boolean }>('sales/lookups/areas')).toMatchObject({ customerRequired: true });
    expect(await api.call('POST', 'sales/customers', 'AR', typed)).toMatchObject({ status: 400, body: { errors: [{ field: 'area', message: "Pick the customer's area." }] } });
    expect(await api.call('POST', 'sales/customers', 'AR', { ...typed, area: 'Nowhere' })).toMatchObject({ status: 400, body: { errors: [{ field: 'area', message: 'Pick the area from the list.' }] } });
    const r = await api.call<{ code: string; creditTermDays: number; creditLimit: string | null }>('POST', 'sales/customers', 'AR', { ...typed, area: 'Johor' });
    expect(r.status).toBe(201);
    const row = await api.prisma.mdmCustomer.findFirstOrThrow({ where: { code: r.body.code } });
    expect(row).toMatchObject({ name: 'TAN MEI LING', phone: '+60127778888', creditTermDays: 7, branchCode: 'HQ', area: 'Johor' });
    expect(row.creditLimit?.toNumber()).toBe(10000);
  });

  it('gives every area a short code for document numbers, one per company (3 Dec 2026)', async () => {
    expect(await api.call('POST', 'core/reference/areas', 'ADM', { name: 'Kuala Lumpur' })).toMatchObject({ status: 400, body: { errors: [{ field: 'code' }] } });
    expect(await api.call('POST', 'core/reference/areas', 'ADM', { name: 'Kuala Lumpur', code: 'k l' })).toMatchObject({ status: 400, body: { errors: [{ field: 'code' }] } });
    const saved = await api.call<{ lists: { areas: { id: string; name: string; code: string | null; version: number }[] } }>('POST', 'core/reference/areas', 'ADM', { name: 'Kuala Lumpur', code: 'kl' });
    expect(saved.status).toBe(201);
    const kl = saved.body.lists.areas.find((a) => a.name === 'Kuala Lumpur')!;
    expect(kl.code).toBe('KL');
    expect(await api.call('POST', 'core/reference/areas', 'ADM', { name: 'Klang Valley', code: 'KL' })).toMatchObject({ status: 400, body: { errors: [{ field: 'code', message: 'KL is already the code of “Kuala Lumpur”.' }] } });
    const renamed = await api.call<{ lists: { areas: { name: string; code: string | null }[] } }>('PATCH', `core/reference/areas/${kl.id}`, 'ADM', { name: 'Kuala Lumpur', code: 'KUL', isActive: true, version: kl.version });
    expect(renamed.body.lists.areas.find((a) => a.name === 'Kuala Lumpur')?.code).toBe('KUL');
  });

  it('keeps salesman groups on a list, and a sales agent needs one once the list has any (3 Dec 2026)', async () => {
    const user = await api.prisma.sysUser.findFirstOrThrow({ where: { code: 'AR' }, include: { roles: { include: { role: true } }, branches: { include: { branch: true } } } });
    const form = { name: user.name, email: user.email, jobTitle: user.jobTitle, department: user.department, roles: user.roles.map((r) => ({ roleCode: r.role.code })), branches: user.branches.map((b) => b.branch.code), defaultBranch: user.branches.find((b) => b.isDefault)?.branch.code };
    // No list yet: an agent saves without a group, as before.
    const before = await api.call<{ version: number }>('PATCH', `config/users/${user.id}`, 'ADM', { ...form, version: user.version });
    expect(before.status).toBe(200);
    expect((await api.call('POST', 'core/reference/salesman-groups', 'ADM', { name: 'IWSB' })).status).toBe(201);
    expect(await api.call('PATCH', `config/users/${user.id}`, 'ADM', { ...form, version: before.body.version })).toMatchObject({ status: 400, body: { errors: [{ field: 'salesGroup', message: 'Pick the salesman group of this sales agent.' }] } });
    expect(await api.call('PATCH', `config/users/${user.id}`, 'ADM', { ...form, salesGroup: 'JV-GLOBAL', version: before.body.version })).toMatchObject({ status: 400, body: { errors: [{ field: 'salesGroup' }] } });
    const saved = await api.call<{ salesGroup: string | null }>('PATCH', `config/users/${user.id}`, 'ADM', { ...form, salesGroup: 'IWSB', version: before.body.version });
    expect(saved).toMatchObject({ status: 200, body: { salesGroup: 'IWSB' } });
    const lists = await api.get<{ lists: { 'salesman-groups': { name: string; usedBy: string; refusals: { delete?: string } }[] } }>('core/reference');
    expect(lists.lists['salesman-groups']).toEqual([expect.objectContaining({ name: 'IWSB', usedBy: '1 user', refusals: expect.objectContaining({ delete: expect.stringContaining('cannot be deleted') }) })]);
    const lookups = await api.get<{ salesGroups: string[] }>('config/users/lookups');
    expect(lookups.salesGroups).toEqual(['IWSB']);
  });
});
