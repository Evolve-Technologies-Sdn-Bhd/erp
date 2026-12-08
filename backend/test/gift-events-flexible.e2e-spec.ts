import { reseed, startApi, type Api } from './e2e-helpers';

interface Line { id: string; itemCode: string; lineKind: string; orderedQty: string; unitPrice: string; amount: string; giftEvent: { code: string; name: string } | null; package: { group: number; code: string } | null }
interface AmountGifts { given: { code: string; name: string }[]; declined: { code: string; name: string; reason: string }[]; next: { code: string; shortBy: string; text: string } | null }
interface Order {
  id: string; docNo: string; version: number; status: string; totals: { subtotal: string; total: string }; lines: Line[]; amountGifts: AmountGifts;
  fair: { code: string; label: string } | null; share: { text: string } | null;
}
type Res = { status: number; body: Order & { errors?: { field: string; message: string }[]; code?: string; message?: string } };

/**
 * Gift events made flexible (8 Dec 2026), end to end: each event gives with each package set or once when the order
 * reaches an amount, and is for Fair orders, the other orders or all orders. A Fair order gets only the fair it was sold
 * at, until its valid date. The client's gift slide is covered too: a gift chosen 1 of 4 from the GIFT group, an extra
 * gift on Fair orders, and HYD-AC-O-BOOST free at RM 10,000. Today is Tue 29 Sep 2026.
 */
describe('Gift events: package or order amount, Fair or other orders (end to end)', () => {
  let api: Api;
  const GIFTS = ['AC-IT-SHOWER-HEAD', 'AC-IT-BOTTLE-500L', 'AC-IT-28CM-FRY-PAN', 'AC-OZONE'];
  const FLOW = { useEnquiries: true, officeDraftsQuotations: true, askInstallation: false, reviseOrders: true, shareWhatsapp: true };

  const event = (code: string, over: Record<string, unknown>, gift: string) =>
    api.call('POST', 'core/gift-events', 'ADM', {
      code, name: code, runsFrom: '2026-09-01', runsUntil: '2026-12-31', validUntil: null, allPackages: true, packageCodes: [],
      gifts: [{ itemCode: gift, qty: '1', uomCode: 'PCS' }], giftBy: 'PACKAGE', appliesTo: 'FAIR', ...over,
    });

  beforeAll(async () => {
    reseed();
    api = await startApi();
    expect((await api.call('PUT', 'sales/settings/sales-flow', 'ADM', FLOW)).status).toBe(200);
    expect((await api.call('POST', 'core/reference/item-groups', 'ADM', { name: 'GIFT' })).status).toBe(201);
    for (const code of [...GIFTS, 'HYD-AC-O-BOOST']) {
      const r = await api.call('POST', 'core/items', 'ADM', {
        code, name: code, itemGroup: 'GIFT', type: 'STOCK', baseUom: 'PCS', barcode: null, einvoiceClassification: '022',
        isPurchasable: true, isBuyToOrder: false, purchaseUom: null, purchaseTaxCode: 'SST10', preferredSupplierCode: 'S-0047', reorderLevel: null, packSize: '1',
        isSellable: true, salesUom: null, salesTaxCode: 'SST10', standardCost: '10.00', conversions: [],
      });
      expect(r.status).toBe(201);
    }
    const pkg = (code: string, packagePrice: string, choose: boolean) => api.call('POST', 'core/packages', 'ADM', {
      code, name: code, uomCode: 'SET', salesTaxCode: 'SST10', priceListCode: 'STD-2026', packagePrice,
      giftRule: choose ? 'CHOOSE_ONE' : 'NONE', giftChoose: 1, runsFrom: '2026-09-01', runsUntil: '2026-12-31',
      items: [{ itemCode: 'TB-DIN-06', qty: '1', uomCode: 'PCS' }, { itemCode: 'CH-DIN-01', qty: '6', uomCode: 'PCS' }],
      gifts: choose ? GIFTS.map((itemCode) => ({ itemCode, qty: '1', uomCode: 'PCS' })) : [],
    });
    expect((await pkg('PK-WATER', '2700.00', true)).status).toBe(201);
    expect((await pkg('PK-OTHER', '1000.00', false)).status).toBe(201);
    expect((await pkg('PK-TENK', '10000.00', false)).status).toBe(201);
    for (const [code, over, gift] of [
      ['FAIR-MV', { runsFrom: '2026-09-28', runsUntil: '2026-09-30', validUntil: '2026-10-05' }, 'AC-IT-BOTTLE-500L'],
      ['FAIR-BJ', { runsFrom: '2026-09-25', runsUntil: '2026-09-27', validUntil: '2026-10-05' }, 'AC-IT-28CM-FRY-PAN'],
      ['PROMO-ALL', { appliesTo: 'ALL', allPackages: false, packageCodes: ['PK-OTHER'] }, 'AC-IT-SHOWER-HEAD'],
      ['ROAD', { appliesTo: 'OTHER' }, 'AC-OZONE'],
      ['BOOST5', { giftBy: 'ORDER_AMOUNT', appliesTo: 'ALL', minAmount: '5000', amountBasis: 'BEFORE_TAX' }, 'AC-IT-SHOWER-HEAD'],
      ['BOOST10', { giftBy: 'ORDER_AMOUNT', appliesTo: 'ALL', minAmount: '10000.00', amountBasis: 'BEFORE_TAX' }, 'HYD-AC-O-BOOST'],
      ['FAIRAMT', { giftBy: 'ORDER_AMOUNT', appliesTo: 'FAIR', minAmount: '20000.00', amountBasis: 'WITH_TAX', allPackages: false, packageCodes: ['PK-WATER'] }, 'AC-IT-28CM-FRY-PAN'],
    ] as const) {
      const r = await event(code, over, gift);
      expect([code, r.status, (r.body as { errors?: unknown }).errors]).toEqual([code, 201, undefined]);
    }
    expect((await api.call('POST', 'sales/settings/sales-types', 'ADM', { name: 'Sales', code: 'SALES', color: 'blue' })).status).toBe(201);
    expect((await api.call('POST', 'sales/settings/sales-types', 'ADM', { name: 'Fair', code: 'FAIR', color: 'orange', asksFair: true })).status).toBe(201);
  }, 300_000);

  afterAll(async () => {
    await api?.close();
    reseed();
  }, 300_000);

  const create = (body: Record<string, unknown>) => api.call('POST', 'sales/orders', 'AR', { customerCode: 'C-0102', salesTypeCode: 'SALES', ...body }) as Promise<Res>;
  const read = (id: string) => api.get<Order>(`sales/orders/${id}`, 'AR');
  const save = async (id: string, body: Record<string, unknown>) => api.call('PATCH', `sales/orders/${id}`, 'AR', { version: (await read(id)).version, ...body }) as Promise<Res>;
  /** The free lines: [item, the event that gave it or null for the package's own gift]. */
  const gifts = (o: Order) => o.lines.filter((l) => l.lineKind === 'GIFT').map((l) => [l.itemCode, l.giftEvent?.code ?? null]);
  const amountGiftLines = (o: Order) => o.lines.filter((l) => l.lineKind === 'GIFT' && !l.package).map((l) => [l.itemCode, l.giftEvent?.code, l.unitPrice, l.amount]);
  const water = (qty: string, gift = 'AC-OZONE') => ({ packageCode: 'PK-WATER', qty, giftItemCode: gift });
  const table = (qty: string) => ({ itemCode: 'TB-DIN-06', qty, unitPrice: '1450' });

  describe('Core: how an event gives and for which orders', () => {
    it('needs the amount and its basis, and keeps a valid date for fairs only', async () => {
      const noAmount = await event('BAD-1', { giftBy: 'ORDER_AMOUNT', appliesTo: 'ALL', minAmount: null, amountBasis: null }, 'AC-OZONE');
      expect(noAmount.status).toBe(400);
      expect((noAmount.body as { errors: { field: string }[] }).errors.map((e) => e.field)).toEqual(['minAmount', 'amountBasis']);
      const valid = await event('BAD-2', { appliesTo: 'ALL', validUntil: '2027-01-05' }, 'AC-OZONE');
      expect(valid).toMatchObject({ status: 400, body: { errors: [{ field: 'validUntil', message: 'Valid until is only for fairs: events given with each package set on Fair orders. Leave it empty.' }] } });
      expect((await event('BAD-3', { appliesTo: 'SOME' }, 'AC-OZONE')).status).toBe(400);
    });

    it('shows how each event gives on the list and the record, and logs it', async () => {
      const list = await api.get<{ items: { code: string; amountText: string | null; appliesToLabel: string; giftBy: string }[] }>('core/gift-events?pageSize=50', 'ADM');
      const by = (c: string) => list.items.find((e) => e.code === c)!;
      expect(by('BOOST10')).toMatchObject({ giftBy: 'ORDER_AMOUNT', amountText: 'RM 10,000.00 or more, before tax', appliesToLabel: 'All orders' });
      expect(by('FAIRAMT')).toMatchObject({ amountText: 'RM 20,000.00 or more, with tax', appliesToLabel: 'Fair orders' });
      expect(by('ROAD')).toMatchObject({ giftBy: 'PACKAGE', amountText: null, appliesToLabel: 'Other orders (not Fair)' });
      const row = await api.prisma.mdmGiftEvent.findFirstOrThrow({ where: { code: 'BOOST5' } });
      const detail = await api.get<{ minAmount: string; amountBasis: string; activity: { message: string }[] }>(`core/gift-events/${row.id}`, 'ADM');
      expect(detail).toMatchObject({ minAmount: '5000.00', amountBasis: 'BEFORE_TAX' });
      // A change from package to amount is logged with its words.
      const road = await api.prisma.mdmGiftEvent.findFirstOrThrow({ where: { code: 'ROAD' } });
      const changed = await api.call('PATCH', `core/gift-events/${road.id}`, 'ADM', {
        name: 'ROAD', runsFrom: '2026-09-01', runsUntil: '2026-12-31', validUntil: null, allPackages: true, packageCodes: [], gifts: [{ itemCode: 'AC-OZONE', qty: '1', uomCode: 'PCS' }],
        giftBy: 'PACKAGE', appliesTo: 'ALL', version: road.version,
      });
      expect(changed.status).toBe(200);
      expect((changed.body as { activity: { message: string }[] }).activity[0]!.message).toBe('For: Other orders (not Fair) → All orders');
      const back = await api.call('PATCH', `core/gift-events/${road.id}`, 'ADM', {
        name: 'ROAD', runsFrom: '2026-09-01', runsUntil: '2026-12-31', validUntil: null, allPackages: true, packageCodes: [], gifts: [{ itemCode: 'AC-OZONE', qty: '1', uomCode: 'PCS' }],
        giftBy: 'PACKAGE', appliesTo: 'OTHER', version: road.version + 1,
      });
      expect(back.status).toBe(200);
    });
  });

  describe('Sales: the lists the order form reads', () => {
    it('lists only fairs in the Fair picker, open until their valid date', async () => {
      const fairs = await api.get<{ items: { code: string }[] }>('sales/lookups/fairs?date=2026-09-29', 'AR');
      expect(fairs.items.map((f) => f.code)).toEqual(['FAIR-BJ', 'FAIR-MV']);
    });

    it('lists the amount events from the lowest amount up', async () => {
      const r = await api.get<{ fairTypes: boolean; items: { code: string; minAmount: string; appliesTo: string; gifts: { itemName: string }[] }[] }>('sales/lookups/amount-gifts?date=2026-09-29', 'AR');
      expect(r.fairTypes).toBe(true);
      expect(r.items.map((e) => [e.code, e.minAmount, e.appliesTo])).toEqual([['BOOST5', '5000.00', 'ALL'], ['BOOST10', '10000.00', 'ALL'], ['FAIRAMT', '20000.00', 'FAIR']]);
    });

    it("gives each package its events with who they are for, fairs included after their last day, never an amount event", async () => {
      const r = await api.get<{ items: { code: string; giftChoose: number; gifts: { itemCode: string }[]; events: { code: string; appliesTo: string }[] }[] }>('sales/lookups/packages?date=2026-09-29', 'AR');
      const w = r.items.find((p) => p.code === 'PK-WATER')!;
      expect(w.gifts.map((g) => g.itemCode)).toEqual(GIFTS);
      expect(w.events.map((e) => [e.code, e.appliesTo]).sort()).toEqual([['FAIR-BJ', 'FAIR'], ['FAIR-MV', 'FAIR'], ['ROAD', 'OTHER']]);
      expect(r.items.find((p) => p.code === 'PK-OTHER')!.events.map((e) => e.code).sort()).toEqual(['FAIR-BJ', 'FAIR-MV', 'PROMO-ALL', 'ROAD']);
    });
  });

  describe('Sales: gifts with each package set', () => {
    it('slide 1: the customer chooses 1 of the 4 GIFT items, no more, no less, none other', async () => {
      expect((await create({ lines: [{ packageCode: 'PK-WATER', qty: '1' }] })).body.errors).toEqual([{ field: 'lines[0].giftItemCode', message: 'Pick the free gift for PK-WATER.' }]);
      expect((await create({ lines: [{ packageCode: 'PK-WATER', qty: '1', giftItemCodes: ['AC-OZONE', 'AC-IT-SHOWER-HEAD'] }] })).body.errors).toEqual([{ field: 'lines[0].giftItemCode', message: 'Pick 1 free gift for PK-WATER, not 2.' }]);
      expect((await create({ lines: [water('1', 'HYD-AC-O-BOOST')] })).body.errors).toEqual([{ field: 'lines[0].giftItemCode', message: 'HYD-AC-O-BOOST is not one of the gifts of PK-WATER.' }]);
      for (const g of GIFTS) {
        const ok = await create({ lines: [water('1', g)] });
        expect(ok.status).toBe(201);
        // The chosen gift, and ROAD's gift with the set (an event for other orders).
        expect(ok.body.lines.filter((l) => l.lineKind === 'GIFT').map((l) => [l.itemCode, l.orderedQty, l.unitPrice, l.giftEvent?.code ?? null])).toEqual([[g, '1.0000', '0.0000', null], ['AC-OZONE', '1.0000', '0.0000', 'ROAD']]);
      }
    });

    it('slide 2: a Fair order gets the fair it was sold at, and the events for all orders', async () => {
      const fair = await create({ salesTypeCode: 'FAIR', fairEventCode: 'FAIR-MV', lines: [water('1'), { packageCode: 'PK-OTHER', qty: '1' }] });
      expect(fair.status).toBe(201);
      expect(gifts(fair.body)).toEqual([['AC-OZONE', null], ['AC-IT-BOTTLE-500L', 'FAIR-MV'], ['AC-IT-BOTTLE-500L', 'FAIR-MV'], ['AC-IT-SHOWER-HEAD', 'PROMO-ALL']]);
      // The other order: no fair gift; ROAD for other orders; PROMO-ALL for all orders.
      const other = await create({ lines: [water('1'), { packageCode: 'PK-OTHER', qty: '1' }] });
      expect(gifts(other.body)).toEqual([['AC-OZONE', null], ['AC-OZONE', 'ROAD'], ['AC-IT-SHOWER-HEAD', 'PROMO-ALL'], ['AC-OZONE', 'ROAD']]);
    });

    it('keeps giving a fair after its last day until its valid date, and never two fairs at once', async () => {
      // FAIR-BJ ended on 27 Sep but is valid until 5 Oct; FAIR-MV runs today and must not give too.
      const bj = await create({ salesTypeCode: 'FAIR', fairEventCode: 'FAIR-BJ', lines: [water('1')] });
      expect(bj.status).toBe(201);
      expect(bj.body.fair!.code).toBe('FAIR-BJ');
      expect(gifts(bj.body)).toEqual([['AC-OZONE', null], ['AC-IT-28CM-FRY-PAN', 'FAIR-BJ']]);
      // No fair picked yet: no fair gift; the order cannot be released until one is.
      const none = await create({ salesTypeCode: 'FAIR', lines: [water('1')] });
      expect(gifts(none.body)).toEqual([['AC-OZONE', null]]);
      expect((await api.call('POST', `sales/orders/${none.body.id}/release`, 'AR', { version: none.body.version })).body).toMatchObject({ code: 'FAIR_REQUIRED' });
    });

    it('asks for the lines again when a change of type or fair changes the event gifts', async () => {
      const o = await create({ lines: [water('1')] });
      const moved = await save(o.body.id, { salesTypeCode: 'FAIR', fairEventCode: 'FAIR-MV' });
      expect(moved).toMatchObject({ status: 400, body: { errors: [{ field: 'salesTypeCode', message: 'Save the order with its lines to change the sales type or the fair: the event gifts on them change with it.' }] } });
      const withLines = await save(o.body.id, { salesTypeCode: 'FAIR', fairEventCode: 'FAIR-MV', lines: [water('1')] });
      expect(withLines.status).toBe(200);
      expect(gifts(withLines.body)).toEqual([['AC-OZONE', null], ['AC-IT-BOTTLE-500L', 'FAIR-MV']]);
      // Another fair, lines sent: the gifts follow the fair.
      const bj = await save(o.body.id, { fairEventCode: 'FAIR-BJ', lines: [water('1')] });
      expect(gifts(bj.body)).toEqual([['AC-OZONE', null], ['AC-IT-28CM-FRY-PAN', 'FAIR-BJ']]);
      // A change that moves no event gift needs no lines: the remarks.
      expect((await save(o.body.id, { remarks: 'Call first' })).status).toBe(200);
    });
  });

  describe('Sales: gifts on the order amount', () => {
    it('below every amount: no gift, and says how much more for the first one', async () => {
      const o = await create({ lines: [water('1')] }); // 2,700.00 before tax
      expect(amountGiftLines(o.body)).toEqual([]);
      expect(o.body.amountGifts).toMatchObject({ given: [], declined: [], next: { code: 'BOOST5', shortBy: '2300.00', text: 'Add RM 2,300.00 more for BOOST5 (RM 5,000.00 or more, before tax).' } });
    });

    it('gives only the highest amount reached, and names the next one', async () => {
      const five = await create({ lines: [water('1'), table('2')] }); // 2,700 + 2,900 = 5,600.00
      expect(amountGiftLines(five.body)).toEqual([['AC-IT-SHOWER-HEAD', 'BOOST5', '0.0000', '0.00']]);
      expect(five.body.amountGifts.next).toMatchObject({ code: 'BOOST10', shortBy: '4400.00' });
      const ten = await create({ lines: [water('4')] }); // 10,800.00
      expect(amountGiftLines(ten.body)).toEqual([['HYD-AC-O-BOOST', 'BOOST10', '0.0000', '0.00']]);
      expect(ten.body.amountGifts).toMatchObject({ given: [{ code: 'BOOST10', name: 'BOOST10' }], next: null }); // FAIRAMT is for Fair orders only
    });

    it('slide 3: RM 10,000.00 exactly gives HYD-AC-O-BOOST, and a free gift changes no total', async () => {
      const o = await create({ lines: [{ packageCode: 'PK-TENK', qty: '1' }] });
      expect(o.body.totals).toMatchObject({ subtotal: '10000.00', total: '11000.00' });
      expect(amountGiftLines(o.body)).toEqual([['HYD-AC-O-BOOST', 'BOOST10', '0.0000', '0.00']]);
    });

    it('works the gift out again when a voucher takes the order below the amount, without the lines sent', async () => {
      const o = await create({ lines: [{ packageCode: 'PK-TENK', qty: '1' }] });
      const less = await save(o.body.id, { vouchers: [{ voucherNo: 'V-100', amount: '100.00', description: 'Promo' }] });
      expect(less.status).toBe(200);
      expect(amountGiftLines(less.body)).toEqual([['AC-IT-SHOWER-HEAD', 'BOOST5', '0.0000', '0.00']]);
      expect(less.body.amountGifts.next).toMatchObject({ code: 'BOOST10', shortBy: '100.00' });
      // Every other line stays as it was.
      expect(less.body.lines.filter((l) => l.lineKind === 'PACKAGE').map((l) => l.itemCode)).toEqual(['TB-DIN-06', 'CH-DIN-01']);
      const again = await save(o.body.id, { vouchers: [] });
      expect(amountGiftLines(again.body)).toEqual([['HYD-AC-O-BOOST', 'BOOST10', '0.0000', '0.00']]);
      // The package's items, ROAD's gift with the set, then the amount gift.
      expect(again.body.lines.map((l) => l.itemCode)).toEqual(['TB-DIN-06', 'CH-DIN-01', 'AC-OZONE', 'HYD-AC-O-BOOST']);
    });

    it('lets the customer say no to the gift, with why, and keeps it until it is given again', async () => {
      const o = await create({ lines: [water('4')] });
      expect(await save(o.body.id, { declinedEvents: [{ code: 'BOOST10', reason: '  ' }] })).toMatchObject({ status: 400, body: { errors: [{ field: 'declinedEvents', message: 'Say why the customer does not take the BOOST10 gift.' }] } });
      const no = await save(o.body.id, { declinedEvents: [{ code: 'boost10', reason: 'Has one already' }] });
      expect(amountGiftLines(no.body)).toEqual([]); // and not BOOST5 instead: one gift per order
      expect(no.body.amountGifts.declined).toEqual([{ code: 'BOOST10', name: 'BOOST10', reason: 'Has one already' }]);
      const kept = await save(o.body.id, { remarks: 'Saved again' });
      expect([amountGiftLines(kept.body), kept.body.amountGifts.declined.length]).toEqual([[], 1]);
      const yes = await save(o.body.id, { declinedEvents: [] });
      expect(amountGiftLines(yes.body)).toEqual([['HYD-AC-O-BOOST', 'BOOST10', '0.0000', '0.00']]);
      // Declining a gift the order does not get is ignored.
      const other = await save(o.body.id, { declinedEvents: [{ code: 'FAIRAMT', reason: 'x' }] });
      expect([amountGiftLines(other.body).length, other.body.amountGifts.declined]).toEqual([1, []]);
    });

    it('counts only the packages named, with tax, on Fair orders: FAIRAMT', async () => {
      // 6 × PK-WATER = 16,200 before tax, 17,820 with tax; the tables do not count for FAIRAMT.
      const short = await create({ salesTypeCode: 'FAIR', fairEventCode: 'FAIR-MV', lines: [water('6'), table('3')] });
      expect(amountGiftLines(short.body)).toEqual([['HYD-AC-O-BOOST', 'BOOST10', '0.0000', '0.00']]);
      // Tax is worked out per line, so the package's tax may be a sen off 10%.
      expect(short.body.amountGifts.next).toMatchObject({ code: 'FAIRAMT', shortBy: expect.stringMatching(/^2(179\.9\d|180\.0\d)$/) });
      expect(short.body.amountGifts.next!.text).toContain('more of PK-WATER for FAIRAMT (RM 20,000.00 or more, with tax).');
      // 7 sets: 20,790 with tax. FAIRAMT is the highest reached, so BOOST10 no longer gives.
      const fair = await save(short.body.id, { lines: [water('7'), table('3')] });
      expect(amountGiftLines(fair.body)).toEqual([['AC-IT-28CM-FRY-PAN', 'FAIRAMT', '0.0000', '0.00']]);
      expect(fair.body.amountGifts.next).toBeNull();
      // The same order as an ordinary sale: FAIRAMT is not for it.
      const sale = await create({ lines: [water('7'), table('3')] });
      expect(amountGiftLines(sale.body)).toEqual([['HYD-AC-O-BOOST', 'BOOST10', '0.0000', '0.00']]);
    });
  });

  describe('released orders', () => {
    let id = '';

    it('releases with the gift, which then stays as it was; the WhatsApp text says it is free', async () => {
      const o = await create({ lines: [water('4')] });
      const r = await api.call<Order>('POST', `sales/orders/${o.body.id}/release`, 'AR', { version: o.body.version });
      expect(r.body.status).toBe('RELEASED');
      id = r.body.id;
      expect(amountGiftLines(r.body)).toEqual([['HYD-AC-O-BOOST', 'BOOST10', '0.0000', '0.00']]);
      expect(r.body.amountGifts.next).toBeNull();
      expect(r.body.share!.text).toContain('• Free: HYD-AC-O-BOOST × 1 PCS');
    });

    it('a revision may change the answer; discarding it puts the gift and the answer back', async () => {
      const revised = await api.call<Order>('POST', `sales/orders/${id}/revise`, 'AR', { version: (await read(id)).version, reason: 'Customer thinks again' });
      expect(revised.status).toBe(201);
      const no = await save(id, { declinedEvents: [{ code: 'BOOST10', reason: 'Does not want it' }] });
      expect(amountGiftLines(no.body)).toEqual([]);
      const back = await api.call<Order>('POST', `sales/orders/${id}/discard-revision`, 'AR', { version: no.body.version });
      expect(back.body.status).toBe('RELEASED');
      expect(amountGiftLines(back.body)).toEqual([['HYD-AC-O-BOOST', 'BOOST10', '0.0000', '0.00']]);
      expect(back.body.amountGifts.declined).toEqual([]);
    });
  });

  describe('a company without a Fair sales type', () => {
    beforeAll(async () => {
      await api.prisma.salSalesType.updateMany({ where: { code: 'FAIR' }, data: { asksFair: false } });
    });

    it('gives every event running on the order date on every order, as before fairs', async () => {
      const o = await create({ lines: [water('7')] }); // 18,900 before tax, 20,790 with tax
      // FAIR-BJ has ended (its valid date is for picking it on a Fair order); FAIRAMT now counts for every order.
      expect(gifts(o.body)).toEqual([['AC-OZONE', null], ['AC-IT-BOTTLE-500L', 'FAIR-MV'], ['AC-OZONE', 'ROAD'], ['AC-IT-28CM-FRY-PAN', 'FAIRAMT']]);
    });
  });
});
