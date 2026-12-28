// The Service module runs only where it is turned on. Set before the app is loaded, as service-jobs.e2e-spec.ts does.
process.env.SERVICE_MODULE = 'on';

import * as ExcelJS from 'exceljs';
import { reseed, startApi, type Api } from './e2e-helpers';

interface Line { itemCode: string; lineKind: string; giftEvent?: { code: string; name: string } | null }
interface Order {
  id: string; docNo: string; version: number; status: string; deliveryPostcode: string | null; deliveryState: string | null; deliveryArea: string | null;
  lines: Line[]; fair: { code: string; label: string } | null; technicianGroup: { code: string; text: string | null } | null;
}
interface Job { id: string; docNo: string; version: number; stage: string; technicianGroup: string | null; salesOrderNo: string | null; allowedActions: string[] }
interface Person { id: string; name: string; technicianGroup: string | null; installerCode: string | null; email: string | null; version: number; isActive: boolean }
interface Settings { people: Person[]; technicianGroups: string[] }

/**
 * A client's Sales App slides (7 Dec 2026), end to end: the postcode list that adds its areas and fills in a
 * customer's and an order's state and area; fairs (gift events with a valid date) picked on Fair orders, whose gifts
 * then go only to Fair orders; technician groups on installation orders, the jobs, the people and the board; and an
 * installer signing in with their own code, who sees only their own work. Today is Tue 29 Sep 2026.
 */
describe('Sales App feedback: postcodes, fairs, technician groups, installer codes (end to end)', () => {
  let api: Api;
  let base = '';
  let jobId = '';
  let orderId = '';

  beforeAll(async () => {
    reseed();
    api = await startApi();
    base = `${(await api.app.getUrl()).replace('[::1]', '127.0.0.1')}/api/v1`;
    const flow = await api.call('PUT', 'sales/settings/sales-flow', 'ADM', { useEnquiries: true, officeDraftsQuotations: true, askInstallation: true, agentsAddCustomers: true });
    expect(flow.status).toBe(200);
  }, 300_000);

  afterAll(async () => {
    await api?.close();
    reseed();
  }, 300_000);

  async function workbook(sheets: Record<string, (string | number)[][]>): Promise<Blob> {
    const book = new ExcelJS.Workbook();
    for (const [name, rows] of Object.entries(sheets)) book.addWorksheet(name).addRows([['Postal Code', 'Location', 'State', 'Warehouse Code'], ...rows]);
    return new Blob([await book.xlsx.writeBuffer()]);
  }
  async function importPostcodes(file: Blob, step: 'check' | 'load') {
    const form = new FormData();
    form.append('step', step);
    form.append('file', file, 'Warehouse_by_Area.xlsx');
    const res = await fetch(`${base}/core/postcodes/import`, { method: 'POST', headers: { 'x-dev-user': 'ADM' }, body: form });
    return { status: res.status, body: (await res.json()) as any };
  }
  const order = (id: string) => api.get<Order>(`sales/orders/${id}`, 'AR');

  describe('postcodes', () => {
    it('checks the workbook, then loads it with the areas it names', async () => {
      const file = await workbook({
        KL: [[47100, 'PUCHONG', 'SELANGOR', 'KL'], [47100, 'BANDAR PUCHONG JAYA', 'SELANGOR', 'KL'], [50000, 'KUALA LUMPUR', 'KUALA LUMPUR', 'KL']],
        PN: [[5000, 'ALOR SETAR', 'KEDAH', 'PN']],
        'EM-SABAH': [[88700, 'BEVERLY', 'SABAH', 'EM-SABAH'], ['abc', 'X', 'SABAH', 'EM-SABAH']],
      });
      const check = await importPostcodes(file, 'check');
      expect(check.status).toBe(200);
      expect(check.body.counts).toMatchObject({ rows: 6, ready: 5, added: 5, problems: 1 });
      expect(check.body.newAreas).toEqual([{ name: 'KL', code: 'KL' }, { name: 'PN', code: 'PN' }, { name: 'EM-SABAH', code: null }]);
      expect(await api.prisma.mdmPostcode.count()).toBe(0); // Check saves nothing.

      const load = await importPostcodes(file, 'load');
      expect(load.body.loaded).toBe(true);
      expect(await api.prisma.mdmPostcode.count()).toBe(5);
      const areas = await api.prisma.mdmArea.findMany({ where: { name: { in: ['KL', 'PN', 'EM-SABAH'] } }, orderBy: { name: 'asc' } });
      expect(areas.map((a) => [a.name, a.code])).toEqual([['EM-SABAH', null], ['KL', 'KL'], ['PN', 'PN']]);
      // Loading again changes nothing and adds no area twice.
      expect((await importPostcodes(file, 'load')).body.counts).toMatchObject({ added: 0, updated: 0, unchanged: 5 });
    });

    it('answers a postcode with its state, area and places, the leading zero kept', async () => {
      expect(await api.get('sales/lookups/postcode/05000', 'AR')).toMatchObject({ found: true, state: 'Kedah', area: 'PN', locations: ['ALOR SETAR'] });
      expect(await api.get('sales/lookups/postcode/47100', 'AR')).toMatchObject({ found: true, state: 'Selangor', area: 'KL', locations: ['BANDAR PUCHONG JAYA', 'PUCHONG'] });
      expect(await api.get('sales/lookups/postcode/99999', 'AR')).toMatchObject({ found: false });
    });

    it("fills in a new customer's state and area from the postcode, whatever was typed", async () => {
      const r = await api.call('POST', 'sales/customers', 'AR', { name: 'Lim Ah Kow', phone: '0186602580', address: 'No. 6, Jalan Puchong Tiga, 47100 Puchong, Selangor', postcode: '47100', state: 'Johor', area: 'PN' });
      expect(r.status).toBe(201);
      const c = await api.prisma.mdmCustomer.findFirstOrThrow({ where: { code: r.body.code } });
      expect([c.postcode, c.state, c.area]).toEqual(['47100', 'Selangor', 'KL']);
    });

    it("fills in an order's delivery state and area from its postcode", async () => {
      const r = await api.call<Order>('POST', 'sales/orders', 'AR', {
        customerCode: 'C-0102', lines: [{ itemCode: 'TB-DIN-06', qty: '1', unitPrice: '1450' }], installOption: 'INSTALLATION', installDate: '2026-10-01', deliveryPostcode: '05000', deliveryState: 'Johor',
      });
      expect(r.status).toBe(201);
      expect(r.body).toMatchObject({ deliveryPostcode: '05000', deliveryState: 'Kedah', deliveryArea: 'PN' });
    });
  });

  describe('fairs', () => {
    beforeAll(async () => {
      const pkg = await api.call('POST', 'core/packages', 'ADM', {
        code: 'PK-DIN-06', name: 'Dining set, 6-seater', uomCode: 'SET', salesTaxCode: 'SST10', priceListCode: 'STD-2026', packagePrice: '2700.00',
        giftRule: 'NONE', runsFrom: '2026-09-01', runsUntil: '2026-12-31', items: [{ itemCode: 'TB-DIN-06', qty: '1', uomCode: 'PCS' }, { itemCode: 'CH-DIN-01', qty: '6', uomCode: 'PCS' }], gifts: [],
      });
      expect(pkg.status).toBe(201);
      const event = (code: string, name: string, runsFrom: string, runsUntil: string, validUntil: string | null) =>
        api.call('POST', 'core/gift-events', 'ADM', { code, name, runsFrom, runsUntil, validUntil, allPackages: true, packageCodes: [], gifts: [{ itemCode: 'CU-SET-02', qty: '1', uomCode: 'SET' }] });
      expect((await event('FAIR-BJ', 'STADIUM BUKIT JALIL', '2026-09-25', '2026-09-27', '2026-10-05')).status).toBe(201);
      expect((await event('FAIR-JB', 'JB MID VALLEY', '2026-09-28', '2026-09-30', '2026-10-05')).status).toBe(201);
      expect((await event('FAIR-OLD', 'OLD FAIR', '2026-09-01', '2026-09-03', null)).status).toBe(201);
      expect((await api.call('POST', 'sales/settings/sales-types', 'ADM', { name: 'Sales', code: 'SALES', color: 'blue' })).status).toBe(201);
      expect((await api.call('POST', 'sales/settings/sales-types', 'ADM', { name: 'Fair', code: 'FAIR', color: 'orange', asksFair: true })).status).toBe(201);
    });

    it('refuses a valid date before the last day', async () => {
      const r = await api.call('POST', 'core/gift-events', 'ADM', { code: 'FAIR-BAD', name: 'Bad', runsFrom: '2026-10-01', runsUntil: '2026-10-05', validUntil: '2026-10-04', allPackages: true, packageCodes: [], gifts: [{ itemCode: 'CU-SET-02', qty: '1', uomCode: 'SET' }] });
      expect(r).toMatchObject({ status: 400, body: { errors: [{ field: 'validUntil', message: 'Valid until cannot be before Runs until.' }] } });
    });

    it('lists the fairs open on the order date, until their valid date', async () => {
      const fairs = await api.get<{ items: { code: string; label: string }[] }>('sales/lookups/fairs?date=2026-09-29', 'AR');
      expect(fairs.items.map((f) => f.label)).toEqual(['STADIUM BUKIT JALIL · 25 – 27 Sep 2026', 'JB MID VALLEY · 28 – 30 Sep 2026']);
      expect((await api.get<{ items: unknown[] }>('sales/lookups/fairs?date=2026-10-06', 'AR')).items).toEqual([]);
      const types = await api.get<{ items: { code: string; asksFair: boolean }[] }>('sales/lookups/sales-types', 'AR');
      expect(types.items.find((t) => t.code === 'FAIR')!.asksFair).toBe(true);
    });

    const pkgOrder = (body: Record<string, unknown>) =>
      api.call<Order & { errors?: { field: string; message: string }[] }>('POST', 'sales/orders', 'AR', { customerCode: 'C-0102', lines: [{ packageCode: 'PK-DIN-06', qty: '1' }], installOption: 'DELIVERY', ...body });

    it("gives the gift events' gifts on a Fair order only, and keeps the fair it was sold at", async () => {
      const fair = await pkgOrder({ salesTypeCode: 'FAIR', fairEventCode: 'fair-jb' });
      expect(fair.status).toBe(201);
      expect(fair.body.fair).toEqual({ code: 'FAIR-JB', label: 'JB MID VALLEY · 28 – 30 Sep 2026' });
      expect(fair.body.lines.filter((l) => l.giftEvent).map((l) => [l.itemCode, l.giftEvent!.code])).toEqual([['CU-SET-02', 'FAIR-JB']]);

      const sales = await pkgOrder({ salesTypeCode: 'SALES' });
      expect(sales.status).toBe(201);
      expect(sales.body.fair).toBeNull();
      expect(sales.body.lines.filter((l) => l.giftEvent)).toEqual([]);
    });

    it('refuses a fair on another type, or one not open, and needs it to release a Fair order', async () => {
      expect(await pkgOrder({ salesTypeCode: 'SALES', fairEventCode: 'FAIR-JB' })).toMatchObject({ status: 400, body: { errors: [{ field: 'fairEventCode' }] } });
      expect(await pkgOrder({ salesTypeCode: 'FAIR', fairEventCode: 'FAIR-OLD' })).toMatchObject({ status: 400, body: { errors: [{ field: 'fairEventCode', message: 'FAIR-OLD is not a fair open for orders dated 2026-09-29. Pick one from the list.' }] } });
      const noFair = await pkgOrder({ salesTypeCode: 'FAIR' });
      expect(noFair.status).toBe(201);
      const r = await api.call('POST', `sales/orders/${noFair.body.id}/release`, 'AR', { version: noFair.body.version });
      expect(r).toMatchObject({ status: 409, body: { code: 'FAIR_REQUIRED', message: 'Pick the fair this order was sold at.' } });
    });

    afterAll(async () => {
      // The orders below need no sales type: the types are made inactive so a release does not ask for one.
      const types = await api.prisma.salSalesType.findMany();
      await api.prisma.salSalesType.updateMany({ where: { id: { in: types.map((t) => t.id) } }, data: { isActive: false } });
    });
  });

  describe('technician groups and installer codes', () => {
    let rayson = '';
    let heng = '';

    it('keeps the groups on Core’s reference lists, the name never renamed', async () => {
      for (const [name, description] of [['INSTALL-IN&OUT', 'DELIVERY & INSTALLATION IN & OUT'], ['SUB-INSTALL-COMBO', 'DELIVERY & INSTALLATION INDOOR 3M TUBING & OUTDOOR 3 WAY VALVE + POLY PIPE (10 FEET)']]) {
        expect((await api.call('POST', 'core/reference/technician-groups', 'ADM', { name, description })).status).toBe(201);
      }
      const lists = await api.get<{ lists: Record<string, { id: string; name: string; description: string | null; version: number; refusals: Record<string, string> }[]> }>('core/reference');
      const sub = lists.lists['technician-groups']!.find((g) => g.name === 'SUB-INSTALL-COMBO')!;
      expect(sub.refusals.rename).toMatch(/cannot change/);
      const renamed = await api.call('PATCH', `core/reference/technician-groups/${sub.id}`, 'ADM', { name: 'SUB-X', isActive: true, version: sub.version });
      expect(renamed.status).toBe(400);
    });

    it('asks no group on an order of items alone, and only a group of the option on one with a package (28 Dec 2026)', async () => {
      // Items alone (à la carte): no group asked, none kept, released without one.
      const items = await api.call<Order>('POST', 'sales/orders', 'AR', { customerCode: 'C-0102', lines: [{ itemCode: 'TB-DIN-06', qty: '1', unitPrice: '1450' }], installOption: 'INSTALLATION', installDate: '2026-10-01', technicianGroup: 'SUB-INSTALL-COMBO' });
      expect(items.status).toBe(201);
      expect(items.body.technicianGroup).toBeNull();
      // A Delivery group, once Core keeps one, is the only kind a delivery order with a package takes.
      expect((await api.call('POST', 'core/reference/technician-groups', 'ADM', { name: 'DEL-KL', description: 'DELIVERY ONLY KLANG VALLEY', kind: 'DELIVERY' })).status).toBe(201);
      const del = await api.call<Order>('POST', 'sales/orders', 'AR', { customerCode: 'C-0102', lines: [{ packageCode: 'PK-DIN-06', qty: '1' }], installOption: 'DELIVERY' });
      expect(await api.call('POST', `sales/orders/${del.body.id}/release`, 'AR', { version: del.body.version })).toMatchObject({ status: 409, body: { code: 'TECHNICIAN_GROUP_REQUIRED' } });
      expect(await api.call('PATCH', `sales/orders/${del.body.id}`, 'AR', { version: del.body.version, technicianGroup: 'SUB-INSTALL-COMBO' })).toMatchObject({ status: 400, body: { errors: [{ field: 'technicianGroup' }] } });
      const picked = await api.call<Order>('PATCH', `sales/orders/${del.body.id}`, 'AR', { version: del.body.version, technicianGroup: 'del-kl' });
      expect(picked.body.technicianGroup).toEqual({ code: 'DEL-KL', text: 'DELIVERY ONLY KLANG VALLEY' });
      // Back to Installation: the delivery group is dropped, to be picked again.
      const back = await api.call<Order>('PATCH', `sales/orders/${del.body.id}`, 'AR', { version: picked.body.version, installOption: 'INSTALLATION', installDate: '2026-10-01' });
      expect(back.body.technicianGroup).toBeNull();
    });

    it('needs the group to release an installation with a package, prints it as a line, and gives it to the job', async () => {
      const o = await api.call<Order>('POST', 'sales/orders', 'AR', { customerCode: 'C-0102', lines: [{ packageCode: 'PK-DIN-06', qty: '1' }], installOption: 'INSTALLATION', installDate: '2026-10-01' });
      expect(o.status).toBe(201);
      expect(await api.call('POST', `sales/orders/${o.body.id}/release`, 'AR', { version: o.body.version })).toMatchObject({ status: 409, body: { code: 'TECHNICIAN_GROUP_REQUIRED' } });
      expect(await api.call('PATCH', `sales/orders/${o.body.id}`, 'AR', { version: o.body.version, technicianGroup: 'NOPE' })).toMatchObject({ status: 400, body: { errors: [{ field: 'technicianGroup' }] } });
      const saved = await api.call<Order>('PATCH', `sales/orders/${o.body.id}`, 'AR', { version: o.body.version, technicianGroup: 'sub-install-combo' });
      expect(saved.body.technicianGroup).toEqual({ code: 'SUB-INSTALL-COMBO', text: 'DELIVERY & INSTALLATION INDOOR 3M TUBING & OUTDOOR 3 WAY VALVE + POLY PIPE (10 FEET)' });
      // Not an order line: the total stays the item's.
      expect(saved.body.lines.map((l) => l.itemCode)).not.toContain('SUB-INSTALL-COMBO');
      const released = await api.call<Order>('POST', `sales/orders/${o.body.id}/release`, 'AR', { version: saved.body.version });
      expect(released.body.status).toBe('RELEASED');
      orderId = o.body.id;
      const job = await api.until('the job', async () => (await api.get<{ items: Job[] }>(`service/jobs?q=${o.body.docNo}`)).items.find((j) => j.salesOrderNo === o.body.docNo));
      jobId = job.id;
      expect((await api.get<Job>(`service/jobs/${jobId}`)).technicianGroup).toBe('SUB-INSTALL-COMBO');
    });

    it("puts people in groups, and makes an installer's account from their installer code", async () => {
      const add = (body: Record<string, unknown>) => api.call<Settings & { errors?: { field: string; message: string }[] }>('POST', 'service/settings/people', 'ADM', { role: 'INSTALLER', ...body });
      expect((await add({ name: 'Rayson', technicianGroup: 'INSTALL-IN&OUT' })).status).toBe(201);
      expect(await add({ name: 'Heng', technicianGroup: 'SUB-INSTALL-COMBO', installerCode: 'ins001' })).toMatchObject({ status: 400, body: { errors: [{ field: 'email' }] } });
      expect(await add({ name: 'Heng', technicianGroup: 'SUB-INSTALL-COMBO', installerCode: 'LMY', email: 'heng@example.com' })).toMatchObject({ status: 409, body: { code: 'CODE_TAKEN' } });
      const r = await add({ name: 'Heng', technicianGroup: 'SUB-INSTALL-COMBO', installerCode: 'ins001', email: 'Heng@Example.com' });
      expect(r.status).toBe(201);
      const people = r.body.people;
      rayson = people.find((p) => p.name === 'Rayson')!.id;
      heng = people.find((p) => p.name === 'Heng')!.id;
      expect(people.find((p) => p.name === 'Heng')).toMatchObject({ installerCode: 'INS001', email: 'heng@example.com', technicianGroup: 'SUB-INSTALL-COMBO' });
      const user = await api.prisma.sysUser.findFirstOrThrow({ where: { code: 'INS001' }, include: { roles: { include: { role: true } } } });
      expect([user.name, user.email, user.isActive]).toEqual(['Heng', 'heng@example.com', true]);
      expect(user.roles.map((x) => x.role.code)).toEqual(['INSTALLER_APP']);
      expect((await api.prisma.sysRole.findFirstOrThrow({ where: { code: 'INSTALLER_APP' }, include: { permissions: true } })).permissions.map((p) => p.permission).sort()).toEqual(
        ['sales.delivery.sign', 'sales.view', 'service.claim.edit', 'service.job.record', 'service.view'],
      );
    });

    const book = async (personId: string, start = 600) => {
      const j = await api.get<Job>(`service/jobs/${jobId}`);
      return api.call<Job & { message?: string }>('POST', `service/jobs/${jobId}/book`, 'ADM', { version: j.version, personId, date: '2026-10-01', slotGroupCode: 'STANDARD', start });
    };

    it("books a group's job only to its people; the office changes the group before booking and the order follows", async () => {
      const job = await api.get<Job>(`service/jobs/${jobId}`);
      expect(await book(rayson)).toMatchObject({ status: 409, body: { message: `${job.docNo} is for the SUB-INSTALL-COMBO group and Rayson is in INSTALL-IN&OUT. Change the job's technician group first.` } });
      expect(job.allowedActions).toContain('changeGroup');
      const changed = await api.call<Job>('POST', `service/jobs/${jobId}/technician-group`, 'ADM', { version: job.version, technicianGroup: 'INSTALL-IN&OUT', reason: 'Heng on leave' });
      expect(changed.body.technicianGroup).toBe('INSTALL-IN&OUT');
      const o = await api.until('the order to follow', async () => {
        const x = await order(orderId);
        return x.technicianGroup?.code === 'INSTALL-IN&OUT' ? x : null;
      });
      expect(o.technicianGroup!.text).toBe('DELIVERY & INSTALLATION IN & OUT');
      // Back to Heng's group for the installer below.
      const again = await api.get<Job>(`service/jobs/${jobId}`);
      expect((await api.call('POST', `service/jobs/${jobId}/technician-group`, 'ADM', { version: again.version, technicianGroup: 'SUB-INSTALL-COMBO' })).status).toBe(201);
      expect((await book(heng)).status).toBe(201);
      const booked = await api.get<Job>(`service/jobs/${jobId}`);
      expect(booked.allowedActions).not.toContain('changeGroup');
      expect(await api.call('POST', `service/jobs/${jobId}/technician-group`, 'ADM', { version: booked.version, technicianGroup: 'INSTALL-IN&OUT' })).toMatchObject({ status: 409, body: { code: 'JOB_BOOKED' } });
    });

    it('signed in with their own code, the installer sees only their own work', async () => {
      // Another job, booked to Rayson.
      const other = await api.call<Job>('POST', 'service/jobs', 'ADM', { jobType: 'INSTALLATION', customerCode: 'C-0045', preferredDate: '2026-10-01' });
      const o2 = await api.get<Job>(`service/jobs/${other.body.id}`);
      expect((await api.call('POST', `service/jobs/${other.body.id}/book`, 'ADM', { version: o2.version, personId: rayson, date: '2026-10-01', slotGroupCode: 'STANDARD', start: 600 })).status).toBe(201);

      const me = await api.get<{ person: { id: string; name: string } | null; ownOnly: boolean }>('service/me', 'INS001');
      expect(me).toMatchObject({ person: { id: heng, name: 'Heng' }, ownOnly: true });
      const mine = await api.get<{ items: Job[] }>('service/jobs', 'INS001');
      expect(mine.items.map((j) => j.id)).toEqual([jobId]);
      expect((await api.call('GET', `service/jobs/${other.body.id}`, 'INS001')).status).toBe(404);
      expect((await api.call('GET', `service/jobs/${jobId}`, 'INS001')).status).toBe(200);
      const board = await api.get<{ people: { id: string }[]; notBooked: unknown[] }>('service/board?date=2026-10-01', 'INS001');
      expect(board.people.map((p) => p.id)).toEqual([heng]);
      expect(board.notBooked).toEqual([]);
      // The office is never limited.
      expect((await api.get<{ items: Job[] }>('service/jobs', 'ADM')).items.length).toBeGreaterThan(1);
      expect((await api.get<{ person: unknown }>('service/me', 'ADM')).person).toBeNull();
    });

    it("keeps the installer's account in step with the person, and the code fixed", async () => {
      const settings = await api.get<Settings>('service/settings');
      const h = settings.people.find((p) => p.id === heng)!;
      expect(await api.call('PATCH', `service/settings/people/${heng}`, 'ADM', { name: 'Heng', role: 'INSTALLER', installerCode: 'INS002', version: h.version })).toMatchObject({ status: 400, body: { errors: [{ field: 'installerCode' }] } });
      const off = await api.call('PATCH', `service/settings/people/${heng}`, 'ADM', { name: 'Heng Ah Seng', role: 'INSTALLER', isActive: false, version: h.version });
      expect(off.status).toBe(200);
      const user = await api.prisma.sysUser.findFirstOrThrow({ where: { code: 'INS001' } });
      expect([user.name, user.isActive]).toEqual(['Heng Ah Seng', false]);
    });
  });
});
