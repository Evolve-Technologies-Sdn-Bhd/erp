import { Inject, Injectable } from '@nestjs/common';
import { WMS_CLIENT } from '../integration/integration.ports';
import type { WmsAnswer, WmsClient } from '../integration/wms-client';
import { MASTER_DATA_PORT, type MasterDataPort } from '../master-data/master-data.port';
import type { RequestContext } from '../platform/context/request-context';
import { NotFoundError } from '../platform/http/errors';
import {
  adjustmentRows,
  branchStockRows,
  filterAdjustments,
  filterMoves,
  filterStockTakes,
  reservedBySku,
  stockMoves,
  stockTakeRow,
  stockTakeSheet,
  type WmsAdjustmentLine,
  type WmsMove,
  type WmsReceivingLines,
  type WmsShipmentLines,
  type WmsStockTakeDetail,
  type WmsStockTakeRow,
  type WmsTransfer,
} from './stock.rules';
import { filterInventory, inventoryRows, pageOf, type ErpItemFacts, type WmsProduct, type WmsTagRow } from './wms.rules';

export interface StockQuery {
  page: number;
  pageSize: number;
  status?: string;
  q?: string;
  dateFrom?: string;
  dateTo?: string;
  warehouse?: string;
  group?: string;
  show?: string;
  item?: string;
  reason?: string;
}

const distinct = (values: (string | null | undefined)[]) => [...new Set(values.filter((v): v is string => !!v))].sort();

/**
 * I2 · Core › Inventory › Stock: All Branches Stock, Stock Transactions, Stock Take Sheets and Stock Adjustments. Read only,
 * live from the client's WMS (GET only, nothing stored); Core adds the item's group and reorder level.
 */
@Injectable()
export class WmsStockQuery {
  constructor(
    @Inject(WMS_CLIENT) private readonly client: WmsClient | null,
    @Inject(MASTER_DATA_PORT) private readonly masterData: MasterDataPort,
  ) {}

  private get wms(): WmsClient {
    if (!this.client) throw new NotFoundError('WMS connection');
    return this.client;
  }

  private source(...answers: WmsAnswer<unknown>[]) {
    return { asOf: answers.map((a) => a.asOf).sort()[0] ?? null, stale: answers.some((a) => a.stale), webUrl: this.wms.webUrl };
  }

  /** The WMS answers some lists bare and some as { data }. */
  private async list<T>(path: string): Promise<WmsAnswer<T[]>> {
    const answer = await this.wms.get<T[] | { data?: T[] }>(path);
    const data = Array.isArray(answer.data) ? answer.data : (answer.data?.data ?? []);
    return { ...answer, data };
  }

  private warehouses() {
    return this.list<{ warehouseCode: string; name?: string | null }>('warehouse');
  }

  /** All Branches Stock: each item on the shelf per warehouse, reserved and free, against its reorder level. */
  async byBranch(ctx: RequestContext, q: StockQuery) {
    const [products, tags, warehouses, categories] = await Promise.all([
      this.list<WmsProduct>('product'),
      this.list<WmsTagRow>('epc'),
      this.warehouses(),
      this.list<{ id: number; name: string }>('category'),
    ]);
    const items = await this.masterData.findItems(ctx.tenantId, products.data.map((p) => p.skuCode));
    const erp = new Map<string, ErpItemFacts>(items.map((i) => [i.code, { name: i.name, group: i.itemGroup, reorderLevel: i.reorderLevel }]));
    const groupName = new Map(categories.data.map((c) => [c.id, c.name]));
    const all = warehouses.data.map((w) => w.warehouseCode).sort();
    const shown = q.warehouse ? all.filter((w) => w === q.warehouse) : all;
    const rows = branchStockRows(
      inventoryRows(products.data, tags.data, shown, erp, (p) => (p.categoryId ? (groupName.get(p.categoryId) ?? '—') : '—')),
      reservedBySku(tags.data.filter((t) => !q.warehouse || t.warehouse?.warehouseCode === q.warehouse)),
    );
    // "With stock" by default: items with nothing on the shelf anywhere only when asked for.
    const withStock = q.show === 'all' || q.show === 'out' ? rows : rows.filter((r) => r.total > 0 || q.show === 'low');
    const filtered = filterInventory(withStock, { group: q.group, q: q.q, show: q.show === 'with' ? undefined : q.show }) as typeof rows;
    const sum = (pick: (r: (typeof rows)[number]) => number) => filtered.reduce((s, r) => s + pick(r), 0);
    return {
      ...pageOf(filtered, q.page, q.pageSize),
      statusCounts: { all: filtered.length },
      warehouses: shown.map((code) => ({ code, name: warehouses.data.find((w) => w.warehouseCode === code)?.name ?? code })),
      summary: {
        items: rows.filter((r) => r.total > 0).length,
        stockItems: rows.length,
        units: rows.reduce((s, r) => s + r.total, 0),
        reserved: rows.reduce((s, r) => s + r.reserved, 0),
        belowReorder: rows.filter((r) => r.state === 'LOW').length,
        lowest: rows.find((r) => r.state === 'LOW') ? { itemCode: rows.find((r) => r.state === 'LOW')!.itemCode, total: rows.find((r) => r.state === 'LOW')!.total, reorderLevel: rows.find((r) => r.state === 'LOW')!.reorderLevel } : null,
      },
      totals: { byWarehouse: Object.fromEntries(shown.map((w) => [w, sum((r) => r.byWarehouse[w] ?? 0)])), total: sum((r) => r.total), reserved: sum((r) => r.reserved), free: sum((r) => r.free) },
      options: { warehouses: all, groups: distinct(rows.map((r) => r.group)) },
      source: this.source(products, tags, warehouses, categories),
    };
  }

  private async moves() {
    const [receivings, shipments, transfers, moves, adjustments, products] = await Promise.all([
      this.list<WmsReceivingLines>('receiving'),
      this.list<WmsShipmentLines>('shipping'),
      this.list<WmsTransfer>('stock-transfer'),
      this.list<WmsMove>('internal-movement'),
      this.list<WmsAdjustmentLine>('stock-adjustment'),
      this.list<WmsProduct>('product'),
    ]);
    const sku = new Map(products.data.map((p) => [p.id, p.skuCode]));
    const rows = stockMoves({ receivings: receivings.data, shipments: shipments.data, transfers: transfers.data, moves: moves.data, adjustments: adjustments.data }, (id) => (id === undefined ? null : (sku.get(id) ?? null)));
    return { rows, source: this.source(receivings, shipments, transfers, moves, adjustments, products) };
  }

  /** Stock Transactions: every movement, newest first, one row per item per document. */
  async transactions(q: StockQuery) {
    const { rows, source } = await this.moves();
    const { rows: shown, counts } = filterMoves(rows, q);
    return {
      ...pageOf(shown, q.page, q.pageSize),
      statusCounts: counts,
      options: { warehouses: distinct(rows.map((r) => r.warehouse)), items: [...new Map(rows.map((r) => [r.itemCode, { code: r.itemCode, name: r.itemName }])).values()].sort((a, b) => a.code.localeCompare(b.code)) },
      source,
    };
  }

  /** Stock Take Sheets: the counts made with the handheld. */
  async stockTakes(q: StockQuery) {
    const takes = await this.list<WmsStockTakeRow>('stocktake');
    const rows = takes.data.map(stockTakeRow);
    const { rows: shown, counts } = filterStockTakes(rows, q);
    return { ...pageOf(shown, q.page, q.pageSize), statusCounts: counts, options: { warehouses: distinct(rows.map((r) => r.warehouse)) }, source: this.source(takes) };
  }

  /** One stock take, always fresh: by item, the tags not found and their adjustment. */
  async stockTake(id: number) {
    const detail = await this.wms.find<WmsStockTakeDetail>(`stocktake/${id}`);
    if (!detail) throw new NotFoundError(`Stock take ${id}`);
    const [takes, adjustments] = await Promise.all([this.list<WmsStockTakeRow>('stocktake'), this.list<WmsAdjustmentLine>('stock-adjustment')]);
    const header = takes.data.find((t) => t.id === detail.id);
    return { ...stockTakeSheet({ ...detail, items: detail.items ?? [] }, header ? stockTakeRow(header) : undefined, adjustments.data), source: this.source(takes, adjustments) };
  }

  /** Stock Adjustments: one row per adjustment, with the lines that change stock. */
  async adjustments(q: StockQuery) {
    const lines = await this.list<WmsAdjustmentLine>('stock-adjustment');
    const rows = adjustmentRows(lines.data);
    const { rows: shown, counts } = filterAdjustments(rows, q);
    return {
      ...pageOf(shown, q.page, q.pageSize),
      statusCounts: counts,
      options: { warehouses: distinct(rows.map((r) => r.warehouse)), items: distinct(rows.flatMap((r) => r.items)) },
      source: this.source(lines),
    };
  }
}
