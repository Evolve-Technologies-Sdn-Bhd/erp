import { Controller, Get, Inject } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env';
import { ClockService } from '../clock/clock.service';
import { CurrentContext } from './context.decorators';
import { PermissionCatalogue } from './permission-catalogue';
import { PermissionRegistry } from './permission.registry';
import { USER_DIRECTORY, type RequestContext, type UserDirectory } from './request-context';
import { TenantService } from './tenant.service';

/** The module launcher tiles (Launcher.html). Static until module licensing exists. */
const MODULES = [
  { code: 'core', name: 'Core', tag: 'Master Data · open', state: 'OPEN', route: '/core' },
  { code: 'purchase', name: 'Purchase', tag: 'Designed · open', state: 'OPEN', route: '/purchase' },
  { code: 'sales', name: 'Sales', tag: 'Designed · open', state: 'OPEN', route: '/sales' },
  { code: 'mes', name: 'MES', tag: 'Later', state: 'LATER', route: null },
  { code: 'wms', name: 'WMS', tag: 'Existing', state: 'EXISTING', route: null },
  { code: 'config', name: 'Configuration', tag: 'Users · settings', state: 'OPEN', route: '/config' },
] as const;

/** The Service module (phase 5): a tile only where the server runs it (SERVICE_MODULE=on). */
const SERVICE_TILE = { code: 'service', name: 'Service', tag: 'Installation · jobs', state: 'OPEN', route: '/service' } as const;

/**
 * The Inventory tile (INVENTORY_MODULE=on): one menu over Core's items, units, item groups, prices, packages and tax, the
 * WMS stock screens and purchasing. It has no pages or rules of its own, so it opens for whoever may view Core.
 */
const INVENTORY_TILE = { code: 'inventory', name: 'Inventory', tag: 'Items · stock', state: 'OPEN', route: '/inventory' } as const;

@Controller('me')
export class MeController {
  constructor(
    private readonly registry: PermissionRegistry,
    private readonly catalogue: PermissionCatalogue,
    private readonly clock: ClockService,
    private readonly tenants: TenantService,
    @Inject(USER_DIRECTORY) private readonly directory: UserDirectory,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /** Who the API thinks you are. The frontend shows this in the top bar and hides buttons from it. */
  @Get()
  async me(@CurrentContext() ctx: RequestContext) {
    const branches = await this.directory.listBranches(ctx.tenantId);
    return {
      user: ctx.user,
      tenantId: ctx.tenantId,
      tenantName: await this.tenants.name(),
      authMode: this.config.get('AUTH_MODE', { infer: true }),
      branchCode: ctx.branchCode,
      /** The user's branches with their names, for the branch switch (default first). */
      branches: ctx.user.branchCodes.map((code) => ({ code, name: branches.find((b) => b.code === code)?.name ?? code })),
      permissions: this.registry.permissionsFor(ctx.user.roles),
      /** Every permission in words ("Purchase · View"), so a page can say which one a person is missing. */
      permissionLabels: Object.fromEntries(this.catalogue.modules().flatMap((m) => m.permissions.map((p) => [p.key, `${p.object} · ${p.action}`]))),
      today: this.clock.today(),
      now: this.clock.now().toISOString(),
      timeZone: this.clock.timeZone,
    };
  }

  /**
   * The launcher tiles for this person. A module they cannot view reads NO_ACCESS with no route, so its tile never opens
   * a module that would only refuse them. The WMS tile opens only where a WMS is connected, and MES_TILE=off leaves MES out.
   */
  @Get('modules')
  modules(@CurrentContext() ctx: RequestContext) {
    const viewKey = new Map(this.catalogue.modules().map((m) => [m.module, m.viewKey]));
    const canView = (code: string) => {
      const key = viewKey.get(code === 'inventory' ? 'core' : code);
      return !key || this.registry.has(ctx.user.roles, key);
    };
    const wmsConnected = !!this.config.get('WMS', { infer: true });
    const all = [
      ...MODULES,
      ...(this.config.get('INVENTORY_MODULE', { infer: true }) ? [INVENTORY_TILE] : []),
      ...(this.config.get('SERVICE_MODULE', { infer: true }) ? [SERVICE_TILE] : []),
    ];
    const tiles = this.config.get('MES_TILE', { infer: true }) ? all : all.filter((m) => m.code !== 'mes');
    return {
      items: tiles.map((m) => {
        const tile = m.code === 'wms' && wmsConnected ? { ...m, tag: 'Read only', state: 'OPEN', route: '/wms' } : m;
        if (tile.state !== 'OPEN' || canView(tile.code)) return tile;
        return { ...tile, tag: 'No access', state: 'NO_ACCESS', route: null };
      }),
    };
  }
}
