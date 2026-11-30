import { reseed, startApi, type Api } from './e2e-helpers';

interface Card {
  key: string;
  title: string;
  kind: string;
  views?: string[];
  month?: string;
  note?: string;
  failed: string | null;
  data: any;
}
interface Board {
  board: string;
  cols: number;
  isDefault: boolean;
  cards: Card[];
  items: { key: string; x: number; y: number; w: number; h: number; view?: string }[];
  catalogue: { key: string; onBoard: boolean }[];
  maxCards: number;
}

/**
 * Home dashboards (SRS RPT-035 to RPT-039): each person's charts on the Purchase and Sales homes, with the seed's
 * numbers, saved per person, checked, and limited by the data scopes like every other read.
 */
describe('Home dashboards (end to end)', () => {
  let api: Api;

  beforeAll(async () => {
    reseed();
    api = await startApi();
  }, 300_000);

  afterAll(async () => {
    await api?.close();
    reseed();
  }, 300_000);

  const card = (b: Board, key: string) => b.cards.find((c) => c.key === key)!;

  /** A chart's categories with the first series' values: "Aina Rahman 134860.00". */
  const pairs = (c: Card) => (c.data.categories as string[]).map((k, i) => `${k} ${c.data.series[0].data[i]}`);
  const place = (key: string, x: number, y: number, w = 4, h = 4, view?: string) => ({ key, x, y, w, h, ...(view && { view }) });
  const DEFAULT = [
    'sales.by_month',
    'sales.month_target',
    'sales.ordered_by_agent',
    'sales.by_item_group',
    'sales.quotation_outcomes',
    'sales.by_branch',
    'sales.invoiced_vs_paid',
    'sales.top_customers',
    'sales.receivables_aging',
    'sales.waiting_for_me',
    'sales.recent_orders',
  ];

  it('starts the Sales Manager on the default grid (U4), with the numbers the Sales screens show', async () => {
    const b = await api.get<Board>('sales/dashboard/board', 'NA');
    expect(b).toMatchObject({ board: 'sales', isDefault: true, maxCards: 12 });
    expect(b.cards.map((c) => c.key)).toEqual(DEFAULT);
    expect(b.items[0]).toEqual({ key: 'sales.by_month', x: 0, y: 0, w: 8, h: 4 });
    expect(b.cards.every((c) => c.failed === null)).toBe(true);
    expect(b.catalogue).toHaveLength(13);

    const recent = card(b, 'sales.recent_orders').data.rows as { cells: { no: { text: string } } }[];
    expect(recent).toHaveLength(7);
    expect(recent[0]!.cells.no.text).toBe('SO-0008');
    const waiting = card(b, 'sales.waiting_for_me').data.items as { title: string; chip: { label: string } }[];
    expect(waiting.map((w) => `${w.title.split(' · ')[0]} ${w.chip.label}`)).toEqual(['SO-0002 Credit', 'SO-0008 Credit', 'INV-0003 Price']);
    const agents = card(b, 'sales.ordered_by_agent');
    expect(agents).toMatchObject({ kind: 'chart', month: '2026-09', views: ['hbar', 'bar', 'donut', 'table'] });
    expect(pairs(agents)).toEqual(['Aina Rahman 134860.00', 'Lim Wei Jie 113498.00', 'Faizal Omar 25740.00']);
    expect(agents.data.total).toBe('274098.00');
    // September as Sales by customer: RM 274,098.00 ordered; no target is set, so it is measured against August.
    expect(card(b, 'sales.month_target').data).toMatchObject({ total: '274098.00', target: null, compareText: 'the month before' });
    const months = card(b, 'sales.by_month');
    expect(months.data.categories).toEqual(['2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09']);
    expect(months.data.series[0].data.at(-1)).toBe('274098.00');
    // Balance due 84,640.00, of which 47,740.00 not yet due (the Invoices list).
    const aging = card(b, 'sales.receivables_aging');
    expect(aging.data.total).toBe('84640.00');
    expect(pairs(aging)[0]).toBe('Not yet due 47740.00');
    expect(aging.note).toMatch(/^Balance due RM 84,640\.00 on \d+ invoices/);
  });

  it('saves where each card sits and the chart type picked, and the other charts agree with the reports', async () => {
    const items = [
      place('sales.top_customers', 0, 0, 6, 4, 'donut'),
      place('sales.receivables_aging', 6, 0, 6, 4),
      place('sales.open_by_status', 0, 4, 4, 3, 'table'),
      place('sales.by_month', 4, 4, 8, 5, 'line'),
      place('sales.top_items', 0, 9),
      place('sales.recent_orders', 0, 13, 12, 5),
    ];
    const saved = await api.call<Board>('PUT', 'sales/dashboard/board', 'NA', { items });
    expect(saved.status).toBe(200);
    const b = saved.body;
    expect(b.isDefault).toBe(false);
    expect(b.items).toEqual(items);
    expect(b.catalogue.filter((c) => c.onBoard)).toHaveLength(6);

    // The same as Reports › Sales by customer for September.
    expect(pairs(card(b, 'sales.top_customers'))).toEqual([
      'Kedai Perabot Maju 113498.00',
      'Hotel Seri Bayu Sdn Bhd 97900.00',
      'Villa Damai Resort 36960.00',
      'Restoran Selera Kampung 13090.00',
      'Klinik Sihat Jaya 8250.00',
    ]);
    // The KPI card: 7 open, 2 released, 2 partial; each status opens its list.
    const open = card(b, 'sales.open_by_status');
    expect(pairs(open)).toEqual(['Draft 1', 'Pending approval 2', 'Released 2', 'Partial 2']);
    expect(open.data.links[0]).toBe('/sales/orders?status=draft');
    expect((card(b, 'sales.top_items').data.categories as unknown[]).length).toBeLessThanOrEqual(5);

    // Another person's board is untouched.
    expect((await api.get<Board>('sales/dashboard/board', 'AR')).isDefault).toBe(true);
  });

  it('refuses a card twice, one from another module, one off the board, a chart type it does not offer, and more than 12', async () => {
    const bad = await api.call('PUT', 'sales/dashboard/board', 'NA', {
      items: [place('sales.top_items', 0, 0), place('sales.top_items', 4, 0), place('purchase.buy_soon', 8, 0), place('sales.by_month', 6, 4, 8, 4, 'gauge')],
    });
    expect(bad.status).toBe(400);
    expect(bad.body.errors).toEqual([
      { field: 'items', message: 'A chart can be on the dashboard once (sales.top_items).' },
      { field: 'items', message: 'purchase.buy_soon is not a chart you can add here.' },
      { field: 'items', message: 'sales.by_month does not fit the board: 3 to 12 columns wide, 2 to 8 rows high.' },
      { field: 'items', message: 'sales.by_month cannot be shown as gauge.' },
    ]);
    const many = await api.call('PUT', 'sales/dashboard/board', 'NA', { items: Array.from({ length: 13 }, (_, i) => place(`sales.x${i}`, 0, i * 4)) });
    expect(many.status).toBe(400);
    expect((await api.call('PUT', 'sales/dashboard/board', 'NA', { items: [{ ...place('sales.top_items', 0, 0), view: 'pie' }] })).status).toBe(400);
    expect((await api.call('PUT', 'sales/dashboard/board', 'NA', { cols: 4, cards: [] })).status).toBe(400);
  });

  it('clears every chart, then goes back to the default grid', async () => {
    const cleared = await api.call<Board>('PUT', 'sales/dashboard/board', 'NA', { items: [] });
    expect(cleared.body).toMatchObject({ cards: [], items: [], isDefault: false });
    const reset = await api.call<Board>('DELETE', 'sales/dashboard/board', 'NA');
    expect(reset.status).toBe(200);
    expect(reset.body.isDefault).toBe(true);
    expect(reset.body.cards.map((c) => c.key)).toEqual(DEFAULT);
  });

  it('keeps each agent to their own customers (data scopes, RPT-036)', async () => {
    for (const who of ['AR', 'LWJ']) {
      await api.call('PUT', 'sales/dashboard/board', who, { items: [place('sales.top_customers', 0, 0)] });
    }
    expect(pairs(card(await api.get<Board>('sales/dashboard/board', 'AR'), 'sales.top_customers'))).toEqual(['Hotel Seri Bayu Sdn Bhd 97900.00', 'Villa Damai Resort 36960.00']);
    expect(pairs(card(await api.get<Board>('sales/dashboard/board', 'LWJ'), 'sales.top_customers'))).toEqual(['Kedai Perabot Maju 113498.00']);
  });

  it('shows the Purchase home charts as the Purchase home counted them, and keeps Sales charts from a buyer', async () => {
    const b = await api.get<Board>('purchase/dashboard/board', 'LMY');
    expect(b.cards.map((c) => c.key)).toEqual([
      'purchase.by_month',
      'purchase.month_spend',
      'purchase.committed_by_supplier',
      'purchase.to_receive',
      'purchase.invoices_by_status',
      'purchase.by_branch',
      'purchase.payables_aging',
      'purchase.buy_soon',
      'purchase.waiting_for_me',
      'purchase.orders_by_status',
      'purchase.recent_orders',
    ]);
    expect(b.cards.every((c) => c.failed === null)).toBe(true);
    const spend = card(b, 'purchase.committed_by_supplier');
    // As PurHome: orders released this month (PO-0002; PO-0001 and PO-0004), the migrated ones left out.
    expect(pairs(spend)).toEqual(['Mesin Jahit Pro 25000.00', 'Kilang Kain Jaya 7040.00']);
    expect(card(b, 'purchase.month_spend').data.total).toBe('32040.00');
    expect(spend.note).toBe('Released orders only. PO-0003 (RM 46,200.00) counts once approved.');
    const buy = card(b, 'purchase.buy_soon').data.items as { title: string; aside: string }[];
    // As PurHome: the three closest to running out, below reorder level first. TB-DIN-06 (4 of 5) can wait.
    expect(buy.map((i) => `${i.title.split(' · ')[0]} ${i.aside}`)).toEqual(['SC-WOD-08 5 left · reorder 20', 'VR-LAC-01 3 left · reorder 10', 'CH-DIN-01 0 left · SO-0001 needs 40']);

    // PurHome's third bar is PO-0005, a draft in the seed: released (Purchase handbook, journey C step 2a), it joins.
    const po5 = await api.get<{ id: string; version: number }>(`purchase/orders/${await api.idOf('purchase/orders', 'PO-0005', 'LMY')}`, 'LMY');
    expect((await api.call<{ status: string }>('POST', `purchase/orders/${po5.id}/release`, 'LMY', { version: po5.version })).body.status).toBe('RELEASED');
    expect(pairs(card(await api.get<Board>('purchase/dashboard/board', 'LMY'), 'purchase.committed_by_supplier'))).toEqual([
      'Mesin Jahit Pro 25000.00',
      'Kilang Kain Jaya 7040.00',
      'Tekstil Utara 1540.00',
    ]);

    const more = await api.call<Board>('PUT', 'purchase/dashboard/board', 'LMY', { items: [place('purchase.payables_aging', 0, 0, 6), place('purchase.orders_by_status', 6, 0, 6, 4, 'donut')] });
    expect(more.body.items[1]).toEqual(place('purchase.orders_by_status', 6, 0, 6, 4, 'donut'));
    const owed = card(more.body, 'purchase.payables_aging');
    expect(pairs(owed)[0]).toBe('Not yet due 5434.00');
    expect(card(more.body, 'purchase.orders_by_status').data.total).toBe('11');

    expect((await api.call('GET', 'sales/dashboard/board', 'LMY')).status).toBe(403);
  });
});
