// The Service module runs only where it is turned on. Set before the app is loaded, as service-jobs.e2e-spec.ts does.
process.env.SERVICE_MODULE = 'on';

import { reseed, startApi, type Api } from './e2e-helpers';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * The Sales App's flows (MobileApp/src/app/sales), against the API with the requests the phone sends
 * (features/sales/order.ts toInput, api/sales.ts) and the fields its screens read (api/types.ts). Every screen in
 * order: sign-in, home, customers (new, duplicates, take over), products and packages, the order (draft, change,
 * delete), submitting it (installation, date later, pre-order, delivery, collect, credit approval), a quotation turned
 * into an order, payment, revising, request scheduling, asking to cancel, the lists and the alerts, and what another
 * salesperson cannot see. Aina Rahman (AR) is the salesperson; Faizal Omar (FO) another. Today is Tue 29 Sep 2026.
 */
describe('Sales App: every flow with the phone’s own requests (end to end)', () => {
  let api: Api;
  let base = '';

  beforeAll(async () => {
    reseed();
    api = await startApi();
    base = `${(await api.app.getUrl()).replace('[::1]', '127.0.0.1')}/api/v1`;
    const flow = await api.call('PUT', 'sales/settings/sales-flow', 'ADM', {
      useEnquiries: false, officeDraftsQuotations: false, askInstallation: true, agentsAddCustomers: true, useReceipts: true, reviseOrders: true, preOrders: true, shareWhatsapp: true,
    });
    expect(flow.status).toBe(200);
  }, 300_000);

  afterAll(async () => {
    await api?.close();
    reseed();
  }, 300_000);

  const as = (user: string) => ({
    get: <T = any>(route: string) => api.get<T>(route, user),
    call: <T = any>(method: string, route: string, body?: unknown) => api.call<T>(method, route, user, body),
  });
  const ar = as('AR');
  const fo = as('FO');

  /** What the phone's toInput() sends for a draft (the keys it always sends, then the ones given). */
  const appOrder = (o: Record<string, any>) => ({
    installOption: null, installDate: null, installPeriod: null, contactPhone: '+60123456789', billingName: '', billingAddress: '', paymentMode: '', paymentMethod: '',
    customerPoRef: '', project: '', deliveryWantedBy: null, deliveryPostcode: null, deliveryState: null, vouchers: [],
    ...o,
  });
  const installation = (date: string | null, extra: Record<string, unknown> = {}) => ({
    installOption: 'INSTALLATION', installDate: date, installPeriod: null, siteType: 'LANDED', jobCategory: '', deliveryPostcode: '81100', deliveryState: 'Johor', ...extra,
  });
  const price = async (customerCode: string, itemCode: string) =>
    (await ar.get<{ items: { code: string; listPrice: string | null; inStock: string | null }[] }>(`sales/lookups/items?q=${itemCode}&customerCode=${customerCode}&sellableOnly=1`)).items.find((i) => i.code === itemCode)!;
  const create = (body: Record<string, any>, who = ar) => who.call<any>('POST', 'sales/orders', appOrder(body));
  const release = (o: { id: string; version: number }, who = ar) => who.call<any>('POST', `sales/orders/${o.id}/release`, { version: o.version });

  /** The fields the phone's screens read on an order (api/types.ts OrderDetail). */
  function readsLikeThePhone(o: any) {
    for (const k of ['id', 'docNo', 'revision', 'docDate', 'status', 'statusLabel', 'version', 'customer', 'contactName', 'deliveryAddress', 'deliveryPostcode', 'deliveryState', 'preOrder', 'share', 'installBooking', 'quotation', 'installation', 'lines', 'vouchers', 'totals', 'approval', 'payments', 'activity', 'allowedActions']) {
      expect(o).toHaveProperty(k);
    }
    for (const k of ['subtotal', 'discountTotal', 'voucherTotal', 'taxLines', 'rounding', 'total']) expect(o.totals).toHaveProperty(k);
    for (const l of o.lines) for (const k of ['id', 'lineNo', 'itemCode', 'itemName', 'uomCode', 'unitPrice', 'orderedQty', 'deliveredQty', 'amount', 'discountPct', 'lineKind', 'package']) expect(l).toHaveProperty(k);
    expect(o.customer).toMatchObject({ code: expect.any(String), name: expect.any(String) });
  }

  describe('sign-in and home', () => {
    it('opens in dev mode and gives the salesperson the sales side', async () => {
      expect((await ar.get('auth/mode').catch(() => null)) ?? (await fetch(`${base}/auth/mode`).then((r) => r.json()))).toMatchObject({ mode: 'dev' });
      const me = await ar.get<any>('me');
      expect(me.user).toMatchObject({ code: 'AR', branchCodes: expect.any(Array) });
      // roleOf(): sales.order.edit and no "*" opens the sales side.
      expect(me.permissions).toContain('sales.order.edit');
      expect(me.permissions).not.toContain('*');
      expect((await ar.get<any>('sales/settings/sales-flow')).switches).toMatchObject({ askInstallation: true, agentsAddCustomers: true, useReceipts: true, reviseOrders: true, shareWhatsapp: true });
      expect(await ar.get('service/categories')).toHaveProperty('items');
    });

    it('fills the home: the dashboard, the month, paid orders, aging and the alerts', async () => {
      const d = await ar.get<any>('sales/dashboard');
      expect(d).toHaveProperty('today');
      expect(d.kpis).toMatchObject({
        openOrders: { count: expect.any(Number), total: expect.any(String), released: expect.any(Number), partial: expect.any(Number) },
        toInvoice: { count: expect.any(Number), amount: expect.any(String) },
        waitingForMe: { count: expect.any(Number), summary: expect.any(String) },
        customersOverdue: { count: expect.any(Number), amount: expect.any(String) },
      });
      const m = await ar.get<any>('sales/dashboard/month');
      expect(m).toMatchObject({
        today: expect.any(String), month: expect.any(String), monthText: expect.any(String), scope: 'MINE',
        ordered: { count: expect.any(Number), total: expect.any(String) }, paid: { count: expect.any(Number), total: expect.any(String), beforeTax: expect.any(String) },
      });
      for (const k of ['amount', 'orderedPct', 'paidPct', 'branch']) expect(m.target).toHaveProperty(k);
      const paid = await ar.get<any>('sales/reports/paid-orders');
      expect(paid).toMatchObject({ period: expect.any(String), periods: expect.any(Array), rows: expect.any(Array), totals: { beforeTax: expect.any(String), total: expect.any(String) }, footnote: expect.any(String) });
      expect(paid.kpis).toMatchObject({ paid: { count: expect.any(Number), beforeTax: expect.any(String), total: expect.any(String) }, deposit: { count: expect.any(Number), amount: expect.any(String) }, unpaid: { count: expect.any(Number), amount: expect.any(String) } });
      const aging = await ar.get<any>('sales/reports/customer-aging');
      expect(aging).toMatchObject({ today: expect.any(String), columns: expect.any(Array), rows: expect.any(Array), footnote: expect.any(String) });
      expect(aging.kpis).toMatchObject({ due: { amount: expect.any(String), invoices: expect.any(Number) }, overdue: { amount: expect.any(String), customers: expect.any(Number) }, notDue: { amount: expect.any(String) } });
      for (const r of aging.rows) for (const k of ['customerCode', 'customerName', 'invoices', 'balance', 'overdue', 'cells', 'oldestDays', 'overLimit']) expect(r).toHaveProperty(k);
      // An alert for the salesperson: listed, read one, read all.
      const tenantId = (await api.prisma.sysTenant.findFirstOrThrow()).id;
      await api.prisma.sysNotification.create({ data: { tenantId, userCode: 'AR', kind: 'sales.install.done', title: 'SO-0001: installed', body: 'Collect what is owed', link: '/sales/orders/x' } });
      const n = await ar.get<any>('me/notifications');
      expect(n.unread).toBeGreaterThan(0);
      expect(n.items[0]).toMatchObject({ id: expect.any(String), kind: 'sales.install.done', title: 'SO-0001: installed', body: expect.any(String), link: '/sales/orders/x', createdAt: expect.any(String), read: false });
      expect((await ar.call('POST', `me/notifications/${n.items[0].id}/read`)).status).toBeLessThan(300);
      expect((await ar.get<any>('me/notifications')).items[0].read).toBe(true);
      expect((await ar.call('POST', 'me/notifications/read-all')).status).toBeLessThan(300);
      expect((await ar.get<any>('me/notifications')).unread).toBe(0);
    });
  });

  describe('customers', () => {
    it('lists only my customers and opens one; another salesperson’s answers not found', async () => {
      const mine = await ar.get<any>('core/customers?q=&page=1&pageSize=50');
      expect(mine.items.length).toBeGreaterThan(0);
      for (const c of mine.items) for (const k of ['id', 'code', 'name', 'area', 'branchCode', 'agentName', 'status', 'statusLabel']) expect(c).toHaveProperty(k);
      const one = await ar.get<any>(`core/customers/${mine.items[0].id}`);
      for (const k of ['billingAddress', 'deliveryAddress', 'phone', 'version', 'allowedActions']) expect(one).toHaveProperty(k);
      const theirs = await fo.get<any>('core/customers?q=&page=1&pageSize=50');
      const notMine = theirs.items.find((c: any) => !mine.items.some((x: any) => x.id === c.id));
      if (notMine) expect((await ar.call('GET', `core/customers/${notMine.id}`)).status).toBe(404);
      // Customer Settings: read when allowed, else the phone carries on without them (null).
      expect([200, 403]).toContain((await ar.call('GET', 'core/settings/customers')).status);
    });

    it('adds a new customer after the check, and never the same one twice', async () => {
      const household = { name: 'Tan Ah Kow', phone: '0127775511', address: 'No. 8, Jalan Kenanga, Taman Pelangi, 80400 Johor Bahru, Johor' };
      expect((await ar.call<any>('POST', 'sales/customers/check', household)).body.items).toEqual([]);
      const added = await ar.call<any>('POST', 'sales/customers', { ...household, area: null, postcode: '80400', state: 'Johor', email: null, idNumber: null });
      expect(added.status).toBe(201);
      expect(added.body).toMatchObject({ code: expect.stringMatching(/^C-/), name: 'Tan Ah Kow', deliveryAddress: household.address });
      // The same phone, however typed: the same customer.
      const check = await ar.call<any>('POST', 'sales/customers/check', { ...household, name: 'Someone Else', phone: '+60 12-777 5511' });
      expect(check.body.items[0]).toMatchObject({ code: added.body.code, mine: true, same: true, reasons: expect.arrayContaining(['PHONE']) });
      expect(await ar.call('POST', 'sales/customers', { ...household, name: 'Someone Else', phone: '012 777 5511' })).toMatchObject({ status: 409, body: { code: 'PHONE_IN_USE' } });
      // Only the address alike: a maybe, added once the salesperson says it is someone else.
      const maybe = { name: 'Lee Mei Mei', phone: '0139990000', address: household.address };
      expect(await ar.call('POST', 'sales/customers', maybe)).toMatchObject({ status: 409, body: { code: 'POSSIBLE_DUPLICATE' } });
      expect((await ar.call('POST', 'sales/customers', { ...maybe, notDuplicate: true })).status).toBe(201);
      // Missing fields come back on their fields.
      expect((await ar.call<any>('POST', 'sales/customers', { name: '', phone: '', address: '' })).status).toBe(400);
    });

    it('asks to take over another salesperson’s customer, and keys an order for it meanwhile', async () => {
      const theirs = await fo.call<any>('POST', 'sales/customers', { name: 'Wong Siew Lan', phone: '0168881234', address: 'No. 2, Jalan Mawar, 81200 Johor Bahru, Johor' });
      expect(theirs.status).toBe(201);
      const check = await ar.call<any>('POST', 'sales/customers/check', { name: 'Wong Siew Lan', phone: '0168881234', address: '' });
      expect(check.body.items[0]).toMatchObject({ code: theirs.body.code, mine: false, same: true });
      const ask = await ar.call<any>('POST', 'sales/customers/transfer-requests', { customerCode: theirs.body.code, reason: 'The customer called me' });
      expect(ask.status).toBe(201);
      expect(ask.body).toMatchObject({ customerCode: theirs.body.code, status: 'PENDING' });
      expect((await ar.get<any>('sales/customers/transfer-requests')).items.map((t: any) => t.customerCode)).toContain(theirs.body.code);
      const p = await price(theirs.body.code, 'TB-DIN-06');
      expect((await create({ customerCode: theirs.body.code, lines: [{ itemCode: 'TB-DIN-06', qty: '1', unitPrice: p.listPrice }] })).status).toBe(201);
    });
  });

  describe('products', () => {
    it('prices items from the customer’s price list and says what is in stock', async () => {
      const r = await ar.get<any>('sales/lookups/items?q=&customerCode=C-0102&sellableOnly=1');
      expect(r).toMatchObject({ branchCode: expect.any(String), items: expect.any(Array), groups: expect.any(Array) });
      const t = r.items.find((i: any) => i.code === 'TB-DIN-06');
      for (const k of ['code', 'name', 'group', 'uomCode', 'type', 'pictureUrl', 'taxRate', 'listPrice', 'inStock', 'heldQty', 'state', 'reason']) expect(t).toHaveProperty(k);
      expect(t.listPrice).toBe('1450.0000');
    });

    it('answers the lists the review step reads, empty where the company keeps none', async () => {
      expect(await ar.get('sales/lookups/packages')).toMatchObject({ items: expect.any(Array) });
      expect(await ar.get('sales/lookups/vouchers?kind=VOUCHER')).toMatchObject({ items: expect.any(Array) });
      expect(await ar.get('sales/lookups/vouchers?kind=REBATE')).toMatchObject({ items: expect.any(Array) });
      expect(await ar.get('sales/lookups/areas')).toMatchObject({ items: expect.any(Array) });
      expect(await ar.get('sales/lookups/sales-types')).toEqual({ items: [] });
      expect(await ar.get('sales/lookups/fairs')).toEqual({ items: [] });
      expect(await ar.get('sales/lookups/technician-groups')).toEqual({ items: [] });
      expect(await ar.get('sales/lookups/postcode/81100')).toMatchObject({ found: false });
    });
  });

  describe('the order', () => {
    let draft: any;

    it('saves a draft the way the phone sends it, and reads back what the review and confirm steps show', async () => {
      const r = await create({ customerCode: 'C-0102', ...installation('2026-10-02'), paymentMode: 'PAID', paymentMethod: 'TRANSFER', lines: [{ itemCode: 'TB-DIN-06', qty: '1', unitPrice: '1450.0000' }] });
      expect(r.status).toBe(201);
      draft = r.body;
      readsLikeThePhone(draft);
      expect(draft).toMatchObject({ status: 'DRAFT', deliveryPostcode: '81100', deliveryState: 'Johor', paymentMode: 'PAID', paymentMethod: 'TRANSFER', contactPhone: '+60123456789' });
      expect(draft.installation).toMatchObject({ asked: true, option: 'INSTALLATION', preferredDate: '2026-10-02', siteType: 'LANDED', siteTypeLabel: 'Landed house', text: 'Preferred 2 Oct 2026' });
      expect(draft.allowedActions).toEqual(expect.arrayContaining(['release', 'delete']));
      expect(draft.share).toBeNull(); // only once released
    });

    it('changes the draft with its version, and refuses a stale one', async () => {
      const changed = await ar.call<any>('PATCH', `sales/orders/${draft.id}`, { version: draft.version, ...appOrder({ customerCode: 'C-0102', ...installation('2026-10-02'), lines: [{ itemCode: 'TB-DIN-06', qty: '2', unitPrice: '1450.0000' }] }) });
      expect(changed.status).toBe(200);
      expect(changed.body.lines[0].orderedQty).toBe('2.0000');
      const stale = await ar.call('PATCH', `sales/orders/${draft.id}`, { version: draft.version, customerPoRef: 'X' });
      expect(stale.status).toBe(409);
      draft = changed.body;
    });

    it('deletes a draft', async () => {
      const r = await create({ customerCode: 'C-0102', lines: [{ itemCode: 'TB-DIN-06', qty: '1', unitPrice: '1450.0000' }] });
      expect((await ar.call('DELETE', `sales/orders/${r.body.id}?version=${r.body.version}`)).status).toBeLessThan(300);
      expect((await ar.call('GET', `sales/orders/${r.body.id}`)).status).toBe(404);
    });

    it('submits an installation with every item in stock: released, shared, waiting for payment, and a job made', async () => {
      const r = await release(draft);
      expect(r.status).toBe(201);
      readsLikeThePhone(r.body);
      expect(r.body).toMatchObject({ status: 'RELEASED', payments: { status: 'UNPAID', canRecord: true } });
      expect(r.body.share.text).toContain(r.body.docNo);
      expect(r.body.preOrder).toMatchObject({ isPreOrder: false });
      draft = r.body;
      await api.until('the installation job', async () => (await api.get<any>(`service/jobs?q=${draft.docNo}`)).items.find((j: any) => j.salesOrderNo === draft.docNo));
    });

    it('needs the preferred date when everything is in stock, unless the date may be agreed later', async () => {
      // TB-DIN-06 is in stock: the date is needed (an item short of stock waits for it instead).
      const noDate = await create({ customerCode: 'C-0102', ...installation(null), lines: [{ itemCode: 'TB-DIN-06', qty: '1', unitPrice: '1450.0000' }] });
      expect(noDate.body.installation.dateNeeded).toBe(true);
      expect(await release(noDate.body)).toMatchObject({ status: 409, body: { code: 'INSTALL_DATE_REQUIRED' } });
      await api.call('PUT', 'sales/settings/sales-flow', 'ADM', { useEnquiries: false, officeDraftsQuotations: false, askInstallation: true, installDateLater: true, agentsAddCustomers: true, useReceipts: true, reviseOrders: true, preOrders: true, shareWhatsapp: true });
      const fresh = await ar.get<any>(`sales/orders/${noDate.body.id}`);
      expect(fresh.installation.dateNeeded).toBe(false);
      const r = await release(fresh);
      expect(r.body.status).toBe('RELEASED');
      expect(r.body.installation).toMatchObject({ option: 'INSTALLATION', preferredDate: null });
      // On the Installation Date TBC list.
      expect((await ar.get<any>('sales/orders?install=dateTbc&pageSize=50')).items.map((o: any) => o.id)).toContain(r.body.id);
    });

    it('turns an order with short stock into a pre-order, installed after the stock arrives', async () => {
      // CH-DIN-01 is short: one more than in stock, a small amount, so the credit limit is not the question.
      const ch = await price('C-0102', 'CH-DIN-01');
      expect(Number(ch.inStock ?? 0)).toBeLessThan(50);
      const o = await create({ customerCode: 'C-0102', ...installation(null), lines: [{ itemCode: 'CH-DIN-01', qty: String(Number(ch.inStock ?? 0) + 1), unitPrice: ch.listPrice }] });
      expect(o.body.preOrder).toMatchObject({ switchOn: true, willBe: true });
      const r = await release(o.body);
      expect(r.body).toMatchObject({ status: 'RELEASED', preOrder: { isPreOrder: true } });
      expect(r.body.installation).toMatchObject({ afterStock: true });
      expect((await ar.get<any>('sales/orders?pageSize=50')).items.find((x: any) => x.id === r.body.id).preOrder).toBeTruthy();
    });

    it('asks no installation date for delivery only or collect, and keeps no postcode for them', async () => {
      for (const option of ['DELIVERY', 'COLLECT']) {
        const o = await create({ customerCode: 'C-0102', installOption: option, deliveryPostcode: null, deliveryState: null, lines: [{ itemCode: 'CH-DIN-01', qty: '1', unitPrice: (await price('C-0102', 'CH-DIN-01')).listPrice }] });
        expect(o.body.installation).toMatchObject({ option, preferredDate: null });
        expect((await release(o.body)).body.status).toBe('RELEASED');
      }
    });

    it('sends an order over the credit limit for approval with a reason', async () => {
      const p = await price('C-0012', 'TB-DIN-06');
      const o = await create({ customerCode: 'C-0012', installOption: 'DELIVERY', lines: [{ itemCode: 'TB-DIN-06', qty: '1', unitPrice: p.listPrice }] });
      expect(o.status).toBe(201);
      expect(await release(o.body)).toMatchObject({ status: 409, body: { code: 'CREDIT_APPROVAL_REQUIRED' } });
      const fresh = await ar.get<any>(`sales/orders/${o.body.id}`);
      expect(fresh.allowedActions).toContain('requestApproval');
      const asked = await ar.call<any>('POST', `sales/orders/${o.body.id}/request-approval`, { version: fresh.version, reason: 'Long-time customer, pays monthly' });
      expect(asked.body).toMatchObject({ status: 'PENDING_APPROVAL', approval: { state: expect.any(String) } });
    });

    it('refuses an item without a price or a line the phone got wrong, on its line', async () => {
      const r = await create({ customerCode: 'C-0102', lines: [{ itemCode: 'TB-DIN-06', qty: '0', unitPrice: '1450.0000' }] });
      expect(r.status).toBe(400);
      expect(r.body.errors[0].field).toMatch(/^lines\[0\]/);
      expect((await create({ customerCode: 'C-0102', lines: [] })).status).toBe(400);
    });
  });

  describe('packages', () => {
    beforeAll(async () => {
      const pkg = (code: string, giftRule: string, giftChoose: number) =>
        api.call('POST', 'core/packages', 'ADM', {
          code, name: `Dining set ${code}`, uomCode: 'SET', salesTaxCode: 'SST10', priceListCode: 'STD-2026', packagePrice: '2700.00', giftRule, giftChoose,
          runsFrom: '2026-09-01', runsUntil: '2026-12-31', items: [{ itemCode: 'TB-DIN-06', qty: '1', uomCode: 'PCS' }],
          gifts: [{ itemCode: 'CU-SET-02', qty: '1', uomCode: 'SET' }, { itemCode: 'CH-KID-01', qty: '1', uomCode: 'PCS' }, { itemCode: 'CH-DIN-01', qty: '1', uomCode: 'PCS' }],
        });
      expect((await pkg('PK-ONE', 'CHOOSE_ONE', 1)).status).toBe(201);
      expect((await pkg('PK-TWO', 'CHOOSE_ONE', 2)).status).toBe(201);
      expect((await pkg('PK-ALL', 'ALWAYS', 1)).status).toBe(201);
    });

    it('lists the packages with what the product screen shows', async () => {
      const r = await ar.get<any>('sales/lookups/packages');
      const one = r.items.find((p: any) => p.code === 'PK-ONE');
      for (const k of ['code', 'name', 'uomCode', 'price', 'giftRule', 'giftChoose', 'category', 'terms', 'pictureUrl', 'normalValue', 'saves', 'runsUntil', 'items', 'gifts', 'problem']) expect(one).toHaveProperty(k);
      expect(r.items.find((p: any) => p.code === 'PK-TWO').giftChoose).toBe(2);
    });

    it('takes a package with the gift the customer picked, and asks for it when missing', async () => {
      const ok = await create({ customerCode: 'C-0102', installOption: 'DELIVERY', lines: [{ packageCode: 'PK-ONE', qty: '1', giftItemCode: 'CU-SET-02' }] });
      expect(ok.status).toBe(201);
      expect(ok.body.lines.filter((l: any) => l.lineKind === 'GIFT').map((l: any) => l.itemCode)).toEqual(['CU-SET-02']);
      expect((await create({ customerCode: 'C-0102', lines: [{ packageCode: 'PK-ONE', qty: '1' }] })).status).toBe(400);
      const all = await create({ customerCode: 'C-0102', lines: [{ packageCode: 'PK-ALL', qty: '1' }] });
      expect(all.body.lines.filter((l: any) => l.lineKind === 'GIFT')).toHaveLength(3);
    });

    it('takes a package whose customer picks two gifts, sent as the phone sends them', async () => {
      const two = await create({ customerCode: 'C-0102', lines: [{ packageCode: 'PK-TWO', qty: '1', giftItemCodes: ['CU-SET-02', 'CH-KID-01'] }] });
      expect(two.status).toBe(201);
      expect(two.body.lines.filter((l: any) => l.lineKind === 'GIFT').map((l: any) => l.itemCode).sort()).toEqual(['CH-KID-01', 'CU-SET-02']);
      expect((await create({ customerCode: 'C-0102', lines: [{ packageCode: 'PK-TWO', qty: '1', giftItemCode: 'CU-SET-02' }] })).status).toBe(400);
    });
  });

  describe('a quotation', () => {
    it('saves single products as a quotation, then releases it and turns it into an order', async () => {
      const q = await ar.call<any>('POST', 'sales/quotations', { customerCode: 'C-0102', validUntil: '2026-10-13', lines: [{ itemCode: 'TB-DIN-06', qty: '1', unitPrice: '1450.0000' }] });
      expect(q.status).toBe(201);
      expect(q.body).toMatchObject({ id: expect.any(String), docNo: expect.any(String), version: expect.any(Number) });
      const list = await ar.get<any>('sales/quotations?pageSize=50&sort=-docDate');
      const row = list.items.find((x: any) => x.id === q.body.id);
      for (const k of ['id', 'docNo', 'docDate', 'validUntil', 'customerName', 'total', 'salesOrder', 'status', 'label', 'expired', 'version', 'allowedActions']) expect(row).toHaveProperty(k);
      let v = q.body.version;
      if (row.allowedActions.includes('release')) v = (await ar.call<any>('POST', `sales/quotations/${q.body.id}/release`, { version: v })).body.version;
      const t = await ar.call<any>('POST', `sales/quotations/${q.body.id}/transfer`, { version: v });
      expect(t.status).toBeLessThan(300);
      expect(t.body).toMatchObject({ orderId: expect.any(String), orderNo: expect.any(String) });
      const o = await ar.get<any>(`sales/orders/${t.body.orderId}`);
      expect(o).toMatchObject({ status: 'DRAFT', quotation: { id: q.body.id } });
    });
  });

  describe('after submitting', () => {
    let order: any;

    beforeAll(async () => {
      const o = await create({ customerCode: 'C-0102', ...installation('2026-10-03'), lines: [{ itemCode: 'CH-DIN-01', qty: '2', unitPrice: (await price('C-0102', 'CH-DIN-01')).listPrice }] });
      order = (await release(o.body)).body;
      expect(order.status).toBe('RELEASED');
    });

    it('records a payment with its slip photo, waiting for Account', async () => {
      const form = new FormData();
      form.append('kind', 'PAYMENT_PROOF');
      // A 1×1 PNG.
      form.append('file', new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')], { type: 'image/png' }), 'slip.png');
      const up = await fetch(`${base}/attachments`, { method: 'POST', headers: { 'x-dev-user': 'AR' }, body: form });
      expect(up.status).toBe(201);
      const proof = (await up.json()) as { id: string };
      const tooMuch = await ar.call<any>('POST', 'sales/receipts', { salesOrderId: order.id, docDate: '2026-09-29', kind: 'DEPOSIT', method: 'TRANSFER', amount: '999999.00', payerRef: 'MBB123', note: 'DuitNow QR', proofIds: [proof.id] });
      expect(tooMuch.status).toBe(400);
      const r = await ar.call<any>('POST', 'sales/receipts', { salesOrderId: order.id, docDate: '2026-09-29', kind: 'DEPOSIT', method: 'TRANSFER', amount: '100.00', payerRef: 'MBB123', note: 'DuitNow QR', proofIds: [proof.id] });
      expect(r.status).toBe(201);
      for (const k of ['id', 'docNo', 'docDate', 'status', 'statusLabel', 'salesOrderId', 'salesOrderNo', 'customerName', 'kind', 'kindLabel', 'method', 'methodLabel', 'amount']) expect(r.body).toHaveProperty(k);
      expect(r.body.status).toBe('WAITING');
      const o = await ar.get<any>(`sales/orders/${order.id}`);
      expect(o.payments).toMatchObject({ waiting: '100.00', verified: '0.00' });
      expect((await ar.get<any>('sales/receipts?pageSize=50')).items.map((x: any) => x.id)).toContain(r.body.id);
      order = o;
    });

    it('revises the submitted order, changes it and submits it again; or discards the changes', async () => {
      const rev = await ar.call<any>('POST', `sales/orders/${order.id}/revise`, { version: order.version, reason: 'Customer wants 3' });
      expect(rev.status).toBeLessThan(300);
      expect(rev.body).toMatchObject({ status: 'DRAFT', revisions: { inRevision: true } });
      expect(rev.body.allowedActions).toContain('discardRevision');
      const ch = await ar.call<any>('PATCH', `sales/orders/${order.id}`, { version: rev.body.version, ...appOrder({ customerCode: 'C-0102', ...installation('2026-10-03'), lines: [{ itemCode: 'CH-DIN-01', qty: '3', unitPrice: order.lines[0].unitPrice }] }) });
      expect(ch.status).toBe(200);
      const again = await release(ch.body);
      expect(again.body).toMatchObject({ status: 'RELEASED', revision: expect.any(Number) });
      expect(again.body.lines[0].orderedQty).toBe('3.0000');
      // Revised and discarded: back as it was.
      const rev2 = await ar.call<any>('POST', `sales/orders/${order.id}/revise`, { version: again.body.version, reason: 'Try something' });
      const back = await ar.call<any>('POST', `sales/orders/${order.id}/discard-revision`, { version: rev2.body.version });
      expect(back.body).toMatchObject({ status: 'RELEASED' });
      expect(back.body.lines[0].orderedQty).toBe('3.0000');
      order = back.body;
    });

    it('gives a date-TBC order its day with Request Scheduling (revise, change the day, submit)', async () => {
      const tbc = (await ar.get<any>('sales/orders?install=dateTbc&pageSize=50')).items[0];
      const o = await ar.get<any>(`sales/orders/${tbc.id}`);
      const rev = await ar.call<any>('POST', `sales/orders/${o.id}/revise`, { version: o.version, reason: "Customer's preferred date 5 Oct 2026: request scheduling" });
      const ch = await ar.call<any>('PATCH', `sales/orders/${o.id}`, { version: rev.body.version, installDate: '2026-10-05' });
      expect(ch.status).toBe(200);
      const r = await release(ch.body);
      expect(r.body.installation.preferredDate).toBe('2026-10-05');
      expect((await ar.get<any>('sales/orders?install=dateTbc&pageSize=50')).items.map((x: any) => x.id)).not.toContain(o.id);
    });

    it('asks the office to cancel what is left of the order', async () => {
      const lines = await ar.get<any>(`sales/cancel-orders/order-lines/${order.id}`);
      const send = lines.lines.map((l: any) => ({ soLineId: l.soLineId, qty: String(l.balanceQty) })).filter((l: any) => Number(l.qty) > 0);
      expect(send.length).toBeGreaterThan(0);
      const c = await ar.call<any>('POST', 'sales/cancel-orders', { salesOrderId: order.id, lines: send, reason: 'Customer changed requirement', note: 'Customer moved house' });
      expect(c.status).toBe(201);
      expect(c.body).toMatchObject({ id: expect.any(String), docNo: expect.any(String) });
    });

    it('filters the order list as the Orders tab does', async () => {
      const all = await ar.get<any>('sales/orders?sort=-docDate&pageSize=50');
      for (const o of all.items) for (const k of ['id', 'docNo', 'branchCode', 'docDate', 'customerName', 'preOrder', 'agentName', 'total', 'status', 'statusLabel', 'version', 'allowedActions']) expect(o).toHaveProperty(k);
      for (const f of ['install=today', 'install=toBook', 'install=dateTbc', 'install=donePaymentPending', 'payment=unpaid', 'payment=partial', 'payment=notPaid', 'payment=paid', 'status=draft', 'status=released', 'customer=C-0102', 'q=C-0102', 'dateFrom=2026-09-01&dateTo=2026-09-30']) {
        expect((await ar.call('GET', `sales/orders?${f}&pageSize=50`)).status).toBe(200);
      }
      expect((await ar.get<any>('sales/orders?payment=partial&pageSize=50')).items.map((o: any) => o.id)).not.toContain(order.id); // waiting receipts do not count
    });
  });

  describe('what another salesperson sees', () => {
    it('keeps my orders, quotations and receipts from another salesperson', async () => {
      const mine = (await ar.get<any>('sales/orders?pageSize=50')).items[0];
      expect((await fo.call('GET', `sales/orders/${mine.id}`)).status).toBe(404);
      expect((await fo.get<any>('sales/orders?pageSize=50')).items.map((o: any) => o.id)).not.toContain(mine.id);
      expect((await fo.get<any>('sales/receipts?pageSize=50')).items.every((r: any) => r.recordedByName !== 'Aina Rahman')).toBe(true);
    });
  });
});
