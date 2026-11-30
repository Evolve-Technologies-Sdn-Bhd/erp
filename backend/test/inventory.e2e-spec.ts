// The Inventory tile shows only where it is turned on. Set before the app is loaded, as service-jobs.e2e-spec.ts does.
process.env.INVENTORY_MODULE = 'on';

import { startApi, type Api } from './e2e-helpers';

type Tile = { code: string; name: string; tag: string; state: string; route: string | null };

/**
 * The Inventory tile (INVENTORY_MODULE=on): one menu over Core's items, units, item groups, prices, packages and tax, the
 * WMS stock screens and purchasing. It has no pages of its own, so it opens for whoever may view Core. Nothing is saved.
 */
describe('Inventory tile (end to end)', () => {
  let api: Api;

  beforeAll(async () => {
    api = await startApi();
  }, 300_000);

  afterAll(async () => {
    await api?.close();
  });

  it('is on the launcher, after the standard tiles, and opens for whoever may view Core', async () => {
    const tiles = (await api.get<{ items: Tile[] }>('me/modules', 'LMY')).items;
    expect(tiles.find((t) => t.code === 'inventory')).toEqual({ code: 'inventory', name: 'Inventory', tag: 'Items · stock', state: 'OPEN', route: '/inventory' });
    expect(tiles.map((t) => t.code).slice(0, 2)).toEqual(['core', 'purchase']);
    // A sales agent views Core, so Inventory opens for them too; what they may change stays Core's permissions.
    const agent = (await api.get<{ items: Tile[] }>('me/modules', 'AR')).items;
    expect(agent.find((t) => t.code === 'inventory')?.state).toBe('OPEN');
  });
});
