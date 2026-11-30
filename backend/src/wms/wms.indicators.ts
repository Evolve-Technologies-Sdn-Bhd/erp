import { Injectable, OnModuleInit } from '@nestjs/common';
import { ClockService } from '../platform/clock/clock.service';
import type { RequestContext } from '../platform/context/request-context';
import { dec, toQty } from '../platform/http/decimal';
import { chartData as chart } from '../platform/indicators/chart.rules';
import { lastMonths } from '../platform/indicators/indicator.rules';
import { IndicatorRegistry } from '../platform/indicators/indicator.registry';
import type { ChartTone, GridItem, IndicatorBoard, IndicatorResult } from '../platform/indicators/indicator.types';
import { WMS_PERMISSIONS as P } from './wms.permissions';
import { WmsQuery } from './wms.query';
import { movementByMonth, STOCK_STATE_ORDER, tagsByState } from './wms.rules';

const ALL = { page: 1, pageSize: 100_000 };
const TOP = 5;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const STATE_LABEL = { OUT: 'Out of stock', LOW: 'Low', NOT_IN_ERP: 'Not in ERP', IN_STOCK: 'In stock' } as const;
const STATE_TONE: Record<keyof typeof STATE_LABEL, ChartTone> = { OUT: 'bad', LOW: 'warning', NOT_IN_ERP: 'muted', IN_STOCK: 'good' };
/** "OUTDOOR" → "Outdoor", "FREE GIFT" → "Free gift": an ERP item group as words. */
const groupLabel = (code: string) => (code ? code.charAt(0).toUpperCase() + code.slice(1).toLowerCase() : 'No group');

/** The warehouse board (12 columns, rows of 88px): what moves, how stock stands, then what to act on. */
const DEFAULT_GRID: GridItem[] = [
  { key: 'wms.movement', x: 0, y: 0, w: 8, h: 4 },
  { key: 'wms.stock_health', x: 8, y: 0, w: 4, h: 4 },
  { key: 'wms.units_by_warehouse', x: 0, y: 4, w: 4, h: 4 },
  { key: 'wms.units_by_group', x: 4, y: 4, w: 4, h: 4 },
  { key: 'wms.tags_by_status', x: 8, y: 4, w: 4, h: 4 },
  { key: 'wms.needs_attention', x: 0, y: 8, w: 4, h: 4 },
  { key: 'wms.waiting_to_ship', x: 4, y: 8, w: 4, h: 4 },
  { key: 'wms.top_items', x: 8, y: 8, w: 4, h: 4 },
  { key: 'wms.recent_receiving', x: 0, y: 12, w: 12, h: 5 },
];

/**
 * The WMS home's charts, registered with the platform. Each reads the client's WMS when the home opens (one tag is one
 * unit); a chart that cannot be read shows its own message. Only a person's layout is saved, in the ERP.
 */
@Injectable()
export class WmsIndicators implements OnModuleInit {
  constructor(
    private readonly query: WmsQuery,
    private readonly clock: ClockService,
    private readonly registry: IndicatorRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.register(this.board());
  }

  private board(): IndicatorBoard {
    const view = P.VIEW;
    const toInventory = { label: 'Inventory', to: '/wms/inventory' };
    const ranked = ['hbar', 'bar', 'donut', 'table'] as const;
    const parts = ['donut', 'hbar', 'bar', 'table'] as const;
    return {
      key: 'wms',
      defaults: { cols: 2, cards: DEFAULT_GRID.map((g) => g.key), grid: DEFAULT_GRID },
      indicators: [
        {
          key: 'wms.recent_receiving', title: 'Recent receiving', description: 'The latest seven receivings, and how many tags are scanned in.',
          kind: 'table', wide: true, size: { w: 12, h: 5 }, permission: view, link: { label: 'View all', to: '/wms/receiving' }, empty: 'No receivings yet.',
          compute: () => this.recentReceiving(),
        },
        {
          key: 'wms.needs_attention', title: 'Needs attention', description: 'Items out of stock, below their reorder level, or not in the ERP.',
          kind: 'list', size: { w: 4, h: 4 }, permission: view, link: toInventory, empty: 'Every item is well stocked.',
          compute: (ctx) => this.needsAttention(ctx),
        },
        {
          key: 'wms.waiting_to_ship', title: 'Waiting to ship', description: 'Shipments the warehouse has not sent yet.',
          kind: 'list', size: { w: 4, h: 4 }, permission: view, link: { label: 'View all', to: '/wms/shipping' }, empty: 'Nothing is waiting to ship.',
          compute: () => this.waitingToShip(),
        },
        {
          key: 'wms.movement', title: 'Units in and out by month', description: 'Units scanned in and shipped out in each of the last six months.',
          kind: 'chart', views: ['bar', 'line', 'area', 'table'], size: { w: 8, h: 4 }, permission: view, link: { label: 'Receiving', to: '/wms/receiving' }, empty: 'Nothing moved in the last six months.',
          compute: () => this.movement(),
        },
        {
          key: 'wms.stock_health', title: 'Stock health', description: 'Items in stock, low, out of stock, or in the WMS but not in the ERP.',
          kind: 'chart', views: [...parts], size: { w: 4, h: 4 }, permission: view, link: toInventory, empty: 'No items in the WMS yet.',
          compute: (ctx) => this.stockHealth(ctx),
        },
        {
          key: 'wms.units_by_warehouse', title: 'Units by warehouse', description: 'How many units are on the shelves of each warehouse.',
          kind: 'chart', views: [...ranked], size: { w: 4, h: 4 }, permission: view, link: { label: 'Stock location', to: '/wms/stock-location' }, empty: 'Nothing is on the shelves yet.',
          compute: (ctx) => this.unitsByWarehouse(ctx),
        },
        {
          key: 'wms.units_by_group', title: 'Units by item group', description: 'How many units are on the shelves of each item group.',
          kind: 'chart', views: [...parts], size: { w: 4, h: 4 }, permission: view, link: toInventory, empty: 'Nothing is on the shelves yet.',
          compute: (ctx) => this.unitsByGroup(ctx),
        },
        {
          key: 'wms.tags_by_status', title: 'Units by tag status', description: 'Every tag: in the warehouse, reserved, shipped, in quarantine and so on.',
          kind: 'chart', views: [...parts], size: { w: 4, h: 4 }, permission: view, link: { label: 'EPC lookup', to: '/wms/epc-lookup' }, empty: 'No tags in the WMS yet.',
          compute: () => this.tagsByStatus(),
        },
        {
          key: 'wms.top_items', title: 'Most units on hand', description: 'The five items with the most units on the shelves.',
          kind: 'chart', views: [...ranked], size: { w: 4, h: 4 }, permission: view, link: toInventory, empty: 'Nothing is on the shelves yet.',
          compute: (ctx) => this.topItems(ctx),
        },
      ],
    };
  }

  private async recentReceiving(): Promise<IndicatorResult> {
    const { items } = await this.query.receiving({ page: 1, pageSize: 7 });
    return {
      data: {
        kind: 'table',
        columns: [
          { key: 'receiving', label: 'Receiving' },
          { key: 'po', label: 'PO' },
          { key: 'supplier', label: 'Supplier' },
          { key: 'scanned', label: 'Scanned in' },
          { key: 'status', label: 'Status' },
        ],
        rows: items.map((r) => ({
          id: r.id,
          cells: {
            receiving: { text: r.receivingCode, strong: true },
            po: { text: r.po ?? '—' },
            supplier: { text: r.supplierName ?? '—' },
            scanned: { progress: { done: toQty(r.scannedIn), of: toQty(r.received) } },
            status: { chip: { status: r.statusKey, label: r.statusLabel, group: r.statusGroup } },
          },
        })),
      },
    };
  }

  private async needsAttention(ctx: RequestContext): Promise<IndicatorResult> {
    const { items } = await this.query.inventory(ctx, ALL);
    const order = { OUT: 0, LOW: 1, NOT_IN_ERP: 2, IN_STOCK: 3 };
    const rows = items.filter((r) => r.state !== 'IN_STOCK').sort((a, b) => order[a.state] - order[b.state] || a.itemCode.localeCompare(b.itemCode));
    return {
      data: {
        kind: 'list',
        items: rows.slice(0, 7).map((r) => ({
          id: r.id,
          title: `${r.itemCode} · ${r.name}`,
          sub: r.reorderLevel === null ? plural(r.total, 'unit on hand', 'units on hand') : `${plural(r.total, 'unit', 'units')} on hand · reorder level ${Number(r.reorderLevel)}`,
          chip: { status: r.state, label: r.stateLabel, group: r.stateGroup },
          to: `/wms/inventory?q=${encodeURIComponent(r.itemCode)}`,
        })),
      },
    };
  }

  /** Units per name, largest first, without the zeros. */
  private ranked(measure: string, totals: Map<string, number>, limit?: number): IndicatorResult {
    const rows = [...totals.entries()].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit);
    return { data: chart('qty', measure, rows.map(([k]) => k), [{ name: measure, data: rows.map(([, n]) => dec(n)) }]) };
  }

  private async movement(): Promise<IndicatorResult> {
    const months = lastMonths(this.clock.today(), 6);
    const moved = movementByMonth(await this.query.allTags(), months);
    return {
      data: chart('qty', 'Units', months, [
        { name: 'Scanned in', data: moved.in.map((n) => dec(n)) },
        { name: 'Shipped out', data: moved.out.map((n) => dec(n)) },
      ], { dateAxis: true }),
      note: 'One RFID tag is one unit, by the day it was scanned in or shipped.',
    };
  }

  private async stockHealth(ctx: RequestContext): Promise<IndicatorResult> {
    const { items } = await this.query.inventory(ctx, ALL);
    const shown = STOCK_STATE_ORDER.filter((s) => items.some((r) => r.state === s));
    return {
      data: chart('count', 'Items', shown.map((s) => STATE_LABEL[s]), [{ name: 'Items', data: shown.map((s) => dec(items.filter((r) => r.state === s).length)) }], {
        tones: shown.map((s) => STATE_TONE[s]),
      }),
    };
  }

  private async unitsByWarehouse(ctx: RequestContext): Promise<IndicatorResult> {
    const { totals } = await this.query.inventory(ctx, ALL);
    return this.ranked('Units on hand', new Map(Object.entries(totals.byWarehouse)));
  }

  private async unitsByGroup(ctx: RequestContext): Promise<IndicatorResult> {
    const { items } = await this.query.inventory(ctx, ALL);
    const totals = new Map<string, number>();
    for (const r of items) totals.set(groupLabel(r.group), (totals.get(groupLabel(r.group)) ?? 0) + r.total);
    return this.ranked('Units on hand', totals);
  }

  private async tagsByStatus(): Promise<IndicatorResult> {
    const states = tagsByState(await this.query.allTags());
    return { data: chart('qty', 'Units', states.map((s) => s.label), [{ name: 'Units', data: states.map((s) => dec(s.units)) }]) };
  }

  private async topItems(ctx: RequestContext): Promise<IndicatorResult> {
    const { items } = await this.query.inventory(ctx, ALL);
    return this.ranked('Units on hand', new Map(items.map((r) => [r.itemCode, r.total])), TOP);
  }

  private async waitingToShip(): Promise<IndicatorResult> {
    const { items } = await this.query.shipping({ ...ALL, status: 'pending' });
    return {
      data: {
        kind: 'list',
        items: items.slice(0, 7).map((s) => ({
          id: s.id,
          title: `${s.trackingCode} · ${s.order ?? '—'}`,
          sub: [s.customerName, s.destination].filter(Boolean).join(' · '),
          aside: plural(s.units, 'unit', 'units'),
          to: `/wms/shipping?q=${encodeURIComponent(s.trackingCode)}`,
        })),
      },
    };
  }
}
