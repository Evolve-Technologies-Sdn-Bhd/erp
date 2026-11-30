import { autoPlace, effectiveGrid, effectiveLayout, gridErrors, GRID_COLS, keysOf, layoutErrors, MAX_CARDS, MAX_H, MIN_H, MIN_W, type PlaceableDef } from './dashboard.rules';

describe('home dashboard layout (RPT-039)', () => {
  const allowed = new Set(['sales.recent_orders', 'sales.waiting_for_me', 'sales.ordered_by_agent', 'sales.top_customers']);
  const defaults = { cols: 2 as const, cards: ['sales.recent_orders', 'sales.waiting_for_me', 'sales.ordered_by_agent'] };

  it('takes 2 or 3 columns and charts the person may use, each once', () => {
    expect(layoutErrors({ cols: 3, cards: ['sales.top_customers', 'sales.recent_orders'] }, allowed)).toEqual([]);
    expect(layoutErrors({ cols: 2, cards: [] }, allowed)).toEqual([]);
    expect(layoutErrors({ cols: 4 as 2, cards: ['sales.recent_orders', 'sales.recent_orders', 'purchase.buy_soon'] }, allowed)).toEqual([
      { field: 'cols', message: 'Pick 2 or 3 columns.' },
      { field: 'cards', message: 'A chart can be on the dashboard once (sales.recent_orders).' },
      { field: 'cards', message: 'purchase.buy_soon is not a chart you can add here.' },
    ]);
  });

  it(`holds at most ${MAX_CARDS} charts`, () => {
    const many = Array.from({ length: MAX_CARDS + 1 }, (_, i) => `k${i}`);
    expect(layoutErrors({ cols: 2, cards: many }, new Set(many))).toEqual([{ field: 'cards', message: `A dashboard holds at most ${MAX_CARDS} charts. Remove one first.` }]);
  });

  it('starts from the module default, without the charts the person may not see', () => {
    expect(effectiveLayout(null, defaults, allowed)).toEqual({ layout: defaults, isDefault: true });
    expect(effectiveLayout(null, defaults, new Set(['sales.recent_orders']))).toEqual({ layout: { cols: 2, cards: ['sales.recent_orders'] }, isDefault: true });
  });

  it('keeps a saved layout, quietly leaving out charts no longer offered or allowed', () => {
    expect(effectiveLayout({ cols: 3, cards: ['sales.top_customers', 'sales.gone', 42, 'sales.top_customers'] }, defaults, allowed)).toEqual({
      layout: { cols: 3, cards: ['sales.top_customers'] },
      isDefault: false,
    });
    expect(effectiveLayout({ cols: 2, cards: [] }, defaults, allowed)).toEqual({ layout: { cols: 2, cards: [] }, isDefault: false });
    expect(effectiveLayout({ cols: 9, cards: 'nonsense' }, defaults, allowed)).toEqual({ layout: { cols: 2, cards: [] }, isDefault: false });
  });
});

describe('grid dashboards (MES board, RPT-039)', () => {
  const chart = (key: string, w = 4, h = 4): PlaceableDef => ({ key, kind: 'chart', views: ['bar', 'donut'], size: { w, h } });
  const allowed = new Map<string, PlaceableDef>([
    ['a', chart('a', 8)],
    ['b', chart('b')],
    ['c', chart('c', 6)],
    ['t', { key: 't', kind: 'table' }],
  ]);

  it('lays cards out left to right, a card that does not fit starting the next row', () => {
    expect(autoPlace([allowed.get('a')!, allowed.get('b')!, allowed.get('c')!, allowed.get('t')!])).toEqual([
      { key: 'a', x: 0, y: 0, w: 8, h: 4 },
      { key: 'b', x: 8, y: 0, w: 4, h: 4 },
      { key: 'c', x: 0, y: 4, w: 6, h: 4 },
      { key: 't', x: 0, y: 8, w: 8, h: 5 },
    ]);
  });

  it('reads a saved list of keys and a saved grid in reading order', () => {
    expect(keysOf(['b', 'a', 'b'])).toEqual(['b', 'a']);
    expect(keysOf([{ key: 'b', x: 0, y: 4 }, { key: 'a', x: 4, y: 0 }, { key: 'c', x: 0, y: 0 }])).toEqual(['c', 'a', 'b']);
  });

  it('refuses places off the board, cards twice, unknown cards and views a chart does not offer', () => {
    expect(gridErrors([{ key: 'a', x: 0, y: 0, w: 8, h: 4, view: 'donut' }], allowed)).toEqual([]);
    const errors = gridErrors(
      [
        { key: 'a', x: 6, y: 0, w: 8, h: 4 },
        { key: 'b', x: 0, y: 0, w: 2, h: 4 },
        { key: 'b', x: 0, y: 4, w: 4, h: 9 },
        { key: 'z', x: 0, y: 8, w: 4, h: 4 },
        { key: 'c', x: 0, y: 12, w: 4, h: 4, view: 'gauge' },
      ],
      allowed,
    );
    expect(errors.map((e) => e.message)).toEqual([
      'A chart can be on the dashboard once (b).',
      'z is not a chart you can add here.',
      `a does not fit the board: ${MIN_W} to ${GRID_COLS} columns wide, ${MIN_H} to ${MAX_H} rows high.`,
      `b does not fit the board: ${MIN_W} to ${GRID_COLS} columns wide, ${MIN_H} to ${MAX_H} rows high.`,
      `b does not fit the board: ${MIN_W} to ${GRID_COLS} columns wide, ${MIN_H} to ${MAX_H} rows high.`,
      'c cannot be shown as gauge.',
    ]);
  });

  it('shows the default grid, a saved grid put back in range, or an old list laid out', () => {
    const defaults = { cards: ['a', 'b'], grid: [{ key: 'a', x: 0, y: 0, w: 8, h: 4 }, { key: 'x', x: 8, y: 0, w: 4, h: 4 }] };
    expect(effectiveGrid(null, defaults, allowed)).toEqual({ items: [{ key: 'a', x: 0, y: 0, w: 8, h: 4 }], isDefault: true });
    expect(effectiveGrid(null, { cards: ['a', 'b'] }, allowed).items.map((i) => [i.key, i.x, i.y])).toEqual([['a', 0, 0], ['b', 8, 0]]);
    expect(effectiveGrid({ cards: ['c', 'b'] }, defaults, allowed)).toEqual({ items: [{ key: 'a', x: 0, y: 0, w: 8, h: 4 }], isDefault: true });
    expect(effectiveGrid({ cards: [] }, defaults, allowed)).toEqual({ items: [], isDefault: false });
    expect(effectiveGrid({ cards: ['c', 'gone', 'b'] }, { cards: [] }, allowed)).toEqual({
      items: [{ key: 'c', x: 0, y: 0, w: 6, h: 4 }, { key: 'b', x: 6, y: 0, w: 4, h: 4 }],
      isDefault: false,
    });
    expect(
      effectiveGrid({ cards: [{ key: 'b', x: 11, y: 2, w: 4, h: 4, view: 'donut' }, { key: 'c', x: 0, y: 0, w: 'x', h: 3, view: 'gauge' }, { key: 'b', x: 0, y: 0, w: 4, h: 4 }] }, defaults, allowed),
    ).toEqual({
      items: [{ key: 'b', x: 8, y: 2, w: 4, h: 4, view: 'donut' }, { key: 'c', x: 0, y: 0, w: 6, h: 3 }],
      isDefault: false,
    });
  });

  it('keeps an old board readable after a grid is saved', () => {
    expect(effectiveLayout({ cols: 3, cards: [{ key: 'b', x: 4, y: 0 }, { key: 'a', x: 0, y: 0 }] }, { cols: 2, cards: [] }, new Set(['a', 'b']))).toEqual({
      layout: { cols: 3, cards: ['a', 'b'] },
      isDefault: false,
    });
  });
});
