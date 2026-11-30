// Core's Inventory menu is a company setting. Set before the app is loaded, as service-jobs.e2e-spec.ts does.
process.env.CORE_INVENTORY_MENU = 'on';

import { startApi, type Api } from './e2e-helpers';

/**
 * a client's first comment (30 Nov 2026): Core's Items & Units and Prices & Tax "combined to Inventory". The server
 * only says which Core menu the company uses; the pages, rules and permissions are Core's, unchanged.
 */
describe('Core Inventory menu (end to end)', () => {
  let api: Api;

  beforeAll(async () => {
    api = await startApi();
  }, 300_000);

  afterAll(async () => {
    await api?.close();
  });

  it('tells the screens to show Core with its Inventory group, and adds no tile', async () => {
    const modules = await api.get<{ coreMenu: string; items: { code: string }[] }>('me/modules', 'LMY');
    expect(modules.coreMenu).toBe('inventory');
    expect(modules.items.map((t) => t.code)).not.toContain('inventory');
  });
});
