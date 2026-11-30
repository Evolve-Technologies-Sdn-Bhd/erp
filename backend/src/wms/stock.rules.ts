/**
 * I2, the stock screens under Core › Inventory › Stock (a client's first comment, 30 Nov 2026; mockups
 * CoreStock*.html): All Branches Stock, Stock Transactions, Stock Take Sheets and Stock Adjustments. Pure rules that turn
 * what the WMS answers into what the screens show. Read only: stock is counted, moved and adjusted in the WMS
 * (WMS_DATA_OWNERSHIP.md), and the ERP stores none of it.
 */
import type { ChipGroup, InventoryRow, WmsTagRow } from './wms.rules';

const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : null);
const text = (q: string | undefined, ...values: (string | null | undefined)[]) => {
  const t = q?.trim().toLowerCase();
  return !t || values.some((v) => v?.toLowerCase().includes(t));
};
const inDates = (date: string | null, f: { dateFrom?: string; dateTo?: string }) => (!f.dateFrom || (date !== null && date >= f.dateFrom)) && (!f.dateTo || (date !== null && date <= f.dateTo));

// ── All Branches Stock ──────────────────────────────────────────────────────────────────────────────────────────────

/** Tags reserved for an order (ALLOCATED, or flagged reserved while on the shelf), per item. */
export function reservedBySku(tags: WmsTagRow[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const t of tags) {
    const sku = t.product?.skuCode;
    const onShelf = t.status === 'INBOUND' || t.status === 'ALLOCATED';
    if (!sku || !onShelf || !(t.status === 'ALLOCATED' || t.isReserved)) continue;
    out.set(sku, (out.get(sku) ?? 0) + 1);
  }
  return out;
}

export interface BranchStockRow extends InventoryRow {
  reserved: number;
  free: number;
}

/** W01's rows with what is reserved and what is free for Sales to promise. */
export function branchStockRows(rows: InventoryRow[], reserved: Map<string, number>): BranchStockRow[] {
  return rows.map((r) => {
    const held = Math.min(reserved.get(r.itemCode) ?? 0, r.total);
    return { ...r, reserved: held, free: r.total - held };
  });
}

// ── Stock Transactions ──────────────────────────────────────────────────────────────────────────────────────────────

export type MoveKind = 'IN' | 'OUT' | 'TRANSFER' | 'MOVE' | 'ADJUSTMENT';
export const MOVE_TABS = { in: 'IN', out: 'OUT', transfers: 'TRANSFER', moves: 'MOVE', adjustments: 'ADJUSTMENT' } as const;

export interface StockMove {
  id: string;
  date: string | null;
  kind: MoveKind;
  kindLabel: string;
  kindGroup: ChipGroup;
  reference: string;
  itemCode: string;
  itemName: string;
  warehouse: string | null;
  qtyIn: number | null;
  qtyOut: number | null;
  /** Not a stock change yet: waiting for approval, received but not on a shelf, picked but not shipped. */
  pending: boolean;
  status: string;
  note: string | null;
}

interface Product { id?: number; skuCode?: string | null; productCode?: string | null; name?: string | null }
export interface WmsReceivingLines {
  receivingCode: string;
  doNumber?: string | null;
  status?: string | null;
  receivingDate?: string | null;
  createdAt?: string | null;
  warehouse?: { warehouseCode?: string | null } | null;
  order?: { orderNo?: string | null } | null;
  receivingItems?: { quantity?: number | null; product?: Product | null }[];
}
export interface WmsShipmentLines {
  trackingCode: string;
  state?: string | null;
  shippingDate?: string | null;
  createdAt?: string | null;
  destination?: string | null;
  order?: { orderNo?: string | null; createdAt?: string | null; orderItems?: { quantity?: number | null; product?: Product | null }[] } | null;
}
export interface WmsTransfer {
  id: number;
  trackingCode: string;
  status?: string | null;
  reason?: string | null;
  destination?: string | null;
  pic?: string | null;
  createdAt?: string | null;
  fromWarehouse?: { warehouseCode?: string | null } | null;
  toWarehouse?: { warehouseCode?: string | null } | null;
  items?: { productId?: number; quantity?: number | null; product?: Product | null }[];
}
export interface WmsMove {
  id: number;
  trackingCode: string;
  status?: string | null;
  reason?: string | null;
  pic?: string | null;
  createdAt?: string | null;
  warehouse?: { warehouseCode?: string | null } | null;
  items?: { productId?: number; quantity?: number | null; product?: Product | null }[];
}
export interface WmsAdjustmentLine {
  id: number;
  stockAdjustmentId: number;
  adjustmentCode: string;
  status: string;
  date?: string | null;
  createdAt?: string | null;
  pic?: string | null;
  productId?: number;
  productName?: string | null;
  skuCode?: string | null;
  warehouseCode?: string | null;
  warehouseName?: string | null;
  locationName?: string | null;
  rackCode?: string | null;
  type: 'INCREASE' | 'DECREASE';
  qualityStatus?: string | null;
  quantity: number;
  remarks?: string | null;
  epc?: string | null;
  serialNumber?: string | null;
  sourceStockTakeId?: number | null;
  sourceStockTakeCode?: string | null;
}

/** Adds up quantities per item: a document lists one line per tag or per item. */
function perItem<T>(lines: T[], sku: (l: T) => string | null, qty: (l: T) => number, name: (l: T) => string | null) {
  const out = new Map<string, { qty: number; name: string }>();
  for (const l of lines) {
    const code = sku(l);
    if (!code) continue;
    const before = out.get(code);
    out.set(code, { qty: (before?.qty ?? 0) + qty(l), name: before?.name ?? name(l) ?? code });
  }
  return [...out.entries()].map(([code, v]) => ({ code, ...v }));
}

/** An adjustment line changes stock unless it is a tag a stock take found and kept as good. */
export const adjustmentChanges = (l: Pick<WmsAdjustmentLine, 'qualityStatus' | 'sourceStockTakeId'>) => !(l.sourceStockTakeId && l.qualityStatus === 'GOOD');

const ADJ_STATUS: Record<string, { label: string; group: ChipGroup; done: boolean }> = {
  PENDING: { label: 'Waiting approval', group: 'pending', done: false },
  APPROVED: { label: 'Approved', group: 'released', done: false },
  REJECTED: { label: 'Rejected', group: 'cancelled', done: false },
  COMPLETE: { label: 'Completed', group: 'done', done: true },
};

/**
 * One dated list of every stock movement the WMS records, one row per item per document. A transfer between warehouses
 * is two rows: out of one, into the other. A move inside a warehouse changes no stock, so it has no In or Out.
 */
export function stockMoves(
  src: { receivings: WmsReceivingLines[]; shipments: WmsShipmentLines[]; transfers: WmsTransfer[]; moves: WmsMove[]; adjustments: WmsAdjustmentLine[] },
  skuOf: (productId: number | undefined) => string | null,
): StockMove[] {
  const rows: StockMove[] = [];
  const sku = (p: Product | null | undefined, productId?: number) => p?.skuCode ?? skuOf(p?.id ?? productId) ?? null;

  for (const r of src.receivings) {
    const done = r.status === 'COMPLETED';
    for (const i of perItem(r.receivingItems ?? [], (l) => sku(l.product), (l) => l.quantity ?? 0, (l) => l.product?.name ?? null)) {
      rows.push({
        id: `in-${r.receivingCode}-${i.code}`, date: day(r.receivingDate ?? r.createdAt), kind: 'IN', kindLabel: 'Received', kindGroup: done ? 'done' : 'released',
        reference: r.receivingCode, itemCode: i.code, itemName: i.name, warehouse: r.warehouse?.warehouseCode ?? null, qtyIn: i.qty, qtyOut: null,
        pending: !done, status: done ? 'Done' : 'Not on shelf yet', note: [r.order?.orderNo, r.doNumber].filter(Boolean).join(' · ') || null,
      });
    }
  }
  for (const s of src.shipments) {
    const shipped = s.state === 'SHIPPED';
    const cancelled = s.state === 'CANCELLED';
    for (const i of perItem(s.order?.orderItems ?? [], (l) => sku(l.product), (l) => l.quantity ?? 0, (l) => l.product?.name ?? null)) {
      rows.push({
        id: `out-${s.trackingCode}-${i.code}`, date: day(s.shippingDate ?? s.createdAt ?? s.order?.createdAt), kind: 'OUT', kindLabel: shipped ? 'Shipped' : 'Picked', kindGroup: shipped ? 'cancelled' : 'draft',
        reference: s.trackingCode, itemCode: i.code, itemName: i.name, warehouse: null, qtyIn: null, qtyOut: i.qty,
        pending: !shipped, status: shipped ? 'Shipped' : cancelled ? 'Cancelled' : 'Reserved', note: [s.order?.orderNo, s.destination].filter(Boolean).join(' · ') || null,
      });
    }
  }
  for (const t of src.transfers) {
    const sent = t.status !== 'PENDING';
    const arrived = t.status === 'COMPLETED';
    for (const i of perItem(t.items ?? [], (l) => sku(l.product, l.productId), (l) => l.quantity ?? 1, (l) => l.product?.name ?? null)) {
      const to = t.toWarehouse?.warehouseCode ?? null;
      rows.push({
        id: `tr-out-${t.id}-${i.code}`, date: day(t.createdAt), kind: 'TRANSFER', kindLabel: 'Transfer out', kindGroup: 'partial',
        reference: t.trackingCode, itemCode: i.code, itemName: i.name, warehouse: t.fromWarehouse?.warehouseCode ?? null, qtyIn: null, qtyOut: i.qty,
        pending: !sent, status: sent ? 'Sent' : 'Waiting to send', note: [to ? `To ${to}` : t.destination ? `To ${t.destination}` : null, t.reason].filter(Boolean).join(' · ') || null,
      });
      if (to) {
        rows.push({
          id: `tr-in-${t.id}-${i.code}`, date: day(t.createdAt), kind: 'TRANSFER', kindLabel: 'Transfer in', kindGroup: 'partial',
          reference: t.trackingCode, itemCode: i.code, itemName: i.name, warehouse: to, qtyIn: i.qty, qtyOut: null,
          pending: !arrived, status: arrived ? 'Received' : 'On the way', note: [`From ${t.fromWarehouse?.warehouseCode ?? '—'}`, t.reason].filter(Boolean).join(' · '),
        });
      }
    }
  }
  for (const m of src.moves) {
    for (const i of perItem(m.items ?? [], (l) => sku(l.product, l.productId), (l) => l.quantity ?? 1, (l) => l.product?.name ?? null)) {
      rows.push({
        id: `mv-${m.id}-${i.code}`, date: day(m.createdAt), kind: 'MOVE', kindLabel: 'Moved', kindGroup: 'draft',
        reference: m.trackingCode, itemCode: i.code, itemName: i.name, warehouse: m.warehouse?.warehouseCode ?? null, qtyIn: null, qtyOut: null,
        pending: m.status !== 'COMPLETED', status: m.status === 'COMPLETED' ? 'Done' : 'Waiting', note: [`${i.qty} moved within the warehouse`, m.reason].filter(Boolean).join(' · '),
      });
    }
  }
  const byAdjustmentItem = new Map<string, WmsAdjustmentLine[]>();
  for (const l of src.adjustments.filter(adjustmentChanges)) {
    const code = l.skuCode ?? skuOf(l.productId);
    if (!code) continue;
    const key = `${l.adjustmentCode}|${code}|${l.type}`;
    byAdjustmentItem.set(key, [...(byAdjustmentItem.get(key) ?? []), l]);
  }
  for (const [key, lines] of byAdjustmentItem) {
    const [code, sku] = key.split('|') as [string, string];
    const first = lines[0]!;
    const qty = lines.reduce((sum, l) => sum + l.quantity, 0);
    const st = ADJ_STATUS[first.status] ?? { label: first.status, group: 'draft' as ChipGroup, done: false };
    rows.push({
      id: `adj-${key}`, date: day(first.date ?? first.createdAt), kind: 'ADJUSTMENT', kindLabel: 'Adjustment', kindGroup: 'pending',
      reference: code, itemCode: sku, itemName: first.productName ?? sku, warehouse: first.warehouseCode ?? null,
      qtyIn: first.type === 'INCREASE' ? qty : null, qtyOut: first.type === 'DECREASE' ? qty : null,
      pending: !st.done, status: st.label, note: adjustmentNote(first),
    });
  }
  return rows.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || b.reference.localeCompare(a.reference) || a.itemCode.localeCompare(b.itemCode));
}

/** The reason in words, then the WMS's own note without its "(Auto-generated …)" tail. */
function adjustmentNote(l: WmsAdjustmentLine): string | null {
  const reason = l.sourceStockTakeCode ? `${REASON[reasonOf(l)].label} at stock take ${l.sourceStockTakeCode}` : null;
  const remark = l.remarks?.replace(/\s*\(Auto-generated[^)]*\)\s*$/i, '').trim() || null;
  return [reason, remark].filter(Boolean).join(' · ') || null;
}

export function filterMoves(rows: StockMove[], f: { status?: string; item?: string; warehouse?: string; q?: string; dateFrom?: string; dateTo?: string }) {
  const kind = f.status && f.status in MOVE_TABS ? MOVE_TABS[f.status as keyof typeof MOVE_TABS] : null;
  const matching = rows.filter((r) => (!f.item || r.itemCode === f.item) && (!f.warehouse || r.warehouse === f.warehouse) && text(f.q, r.reference, r.itemCode, r.itemName, r.note) && inDates(r.date, f));
  const counts = { all: matching.length, ...Object.fromEntries(Object.entries(MOVE_TABS).map(([tab, k]) => [tab, matching.filter((r) => r.kind === k).length])) };
  return { rows: kind ? matching.filter((r) => r.kind === kind) : matching, counts };
}

// ── Stock Take Sheets ───────────────────────────────────────────────────────────────────────────────────────────────

export interface WmsStockTakeRow {
  id: number;
  stockTakeCode: string;
  date?: string | null;
  createdAt?: string | null;
  warehouseCode?: string | null;
  warehouseName?: string | null;
  carrier?: string | null;
  locationName?: string | null;
  rackCode?: string | null;
  status: string;
  mode?: string | null;
  expectedEpc?: number | null;
  scannedEpc?: number | null;
  missingEpc?: number | null;
}

const TAKE_STATUS: Record<string, { key: string; label: string; group: ChipGroup }> = {
  PENDING: { key: 'counting', label: 'Counting', group: 'released' },
  DONE: { key: 'done', label: 'Done', group: 'done' },
  PROCESSING: { key: 'waiting', label: 'Adjustment waiting', group: 'pending' },
  COMPLETE: { key: 'adjusted', label: 'Adjusted', group: 'done' },
};
export const TAKE_TABS = ['counting', 'done', 'waiting', 'adjusted'] as const;

/** Up to two racks by code; more as a count ("8 racks"), so a list row stays one line. */
export function racksText(racks: string | null | undefined): string | null {
  const list = (racks ?? '').split(',').map((r) => r.trim()).filter(Boolean);
  if (!list.length) return null;
  return list.length > 2 ? `${list.length} racks` : list.join(', ');
}

export function stockTakeRow(s: WmsStockTakeRow) {
  const st = TAKE_STATUS[s.status] ?? { key: 'other', label: s.status, group: 'draft' as ChipGroup };
  const expected = s.expectedEpc ?? 0;
  const found = s.scannedEpc ?? expected - (s.missingEpc ?? 0);
  return {
    id: String(s.id),
    code: s.stockTakeCode,
    date: day(s.date ?? s.createdAt),
    warehouse: s.warehouseCode ?? null,
    warehouseName: s.warehouseName ?? null,
    where: [s.locationName, racksText(s.rackCode)].filter(Boolean).join(' · ') || 'Whole warehouse',
    kind: s.mode === 'PRODUCT' ? 'Products' : 'Whole area',
    countedBy: s.carrier ?? null,
    expected,
    // While counting, nothing is found yet.
    found: s.status === 'PENDING' ? null : found,
    difference: s.status === 'PENDING' ? null : found - expected,
    statusKey: st.key,
    statusLabel: st.label,
    statusGroup: st.group,
  };
}

export function filterStockTakes(rows: ReturnType<typeof stockTakeRow>[], f: { status?: string; warehouse?: string; q?: string; dateFrom?: string; dateTo?: string }) {
  const matching = rows.filter((r) => (!f.warehouse || r.warehouse === f.warehouse) && text(f.q, r.code, r.where, r.countedBy) && inDates(r.date, f));
  const counts = { all: matching.length, ...Object.fromEntries(TAKE_TABS.map((k) => [k, matching.filter((r) => r.statusKey === k).length])) };
  const tab = f.status && f.status !== 'all' ? matching.filter((r) => r.statusKey === f.status) : matching;
  return { rows: tab.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || b.code.localeCompare(a.code)), counts };
}

export interface WmsStockTakeDetail {
  id: number;
  stockTakeCode: string;
  date?: string | null;
  warehouse?: string | null;
  location?: string | null;
  rack?: string | null;
  carrier?: string | null;
  status: string;
  mode?: string | null;
  items: {
    id: number;
    epc?: string | null;
    serialNumber?: string | null;
    quantity: number;
    expectedQuantity: number;
    countedAt?: string | null;
    product?: Product | null;
    locationName?: string | null;
    rackCode?: string | null;
  }[];
}

/** One stock take: per item what was expected and found, and the tags not found with the adjustment that took them. */
export function stockTakeSheet(d: WmsStockTakeDetail, header: ReturnType<typeof stockTakeRow> | undefined, adjustments: WmsAdjustmentLine[]) {
  const counting = d.status === 'PENDING';
  const byItem = new Map<string, { itemCode: string; name: string; racks: Set<string>; expected: number; found: number }>();
  for (const i of d.items) {
    const code = i.product?.skuCode ?? '—';
    const row = byItem.get(code) ?? { itemCode: code, name: i.product?.name ?? code, racks: new Set<string>(), expected: 0, found: 0 };
    row.expected += i.expectedQuantity;
    row.found += i.quantity;
    if (i.rackCode) row.racks.add(i.rackCode);
    byItem.set(code, row);
  }
  const mine = adjustments.filter((a) => a.sourceStockTakeCode === d.stockTakeCode || (a.sourceStockTakeId !== null && a.sourceStockTakeId === d.id));
  const adjustmentOf = (epc: string | null | undefined) => mine.find((a) => epc && a.epc === epc)?.adjustmentCode ?? null;
  const items = [...byItem.values()].sort((a, b) => a.itemCode.localeCompare(b.itemCode)).map((r) => ({
    itemCode: r.itemCode, name: r.name, racks: [...r.racks].sort().join(', '), expected: r.expected,
    found: counting ? null : r.found, difference: counting ? null : r.found - r.expected,
  }));
  const missing = counting
    ? []
    : d.items
        .filter((i) => i.quantity < i.expectedQuantity)
        .map((i) => ({ epc: i.epc ?? null, serial: i.serialNumber ?? null, itemCode: i.product?.skuCode ?? '—', rack: i.rackCode ?? i.locationName ?? null, adjustment: adjustmentOf(i.epc) }));
  return {
    id: d.id,
    code: d.stockTakeCode,
    date: day(d.date),
    warehouse: header?.warehouse ?? null,
    warehouseName: d.warehouse ?? header?.warehouseName ?? null,
    location: d.location ?? null,
    racks: d.rack ?? null,
    kind: d.mode === 'PRODUCT' ? `Products: ${items.map((i) => i.itemCode).join(', ')}` : 'Whole area',
    countedBy: d.carrier ?? null,
    statusLabel: header?.statusLabel ?? d.status,
    statusGroup: header?.statusGroup ?? ('draft' as ChipGroup),
    items,
    totals: { expected: items.reduce((s, i) => s + i.expected, 0), found: counting ? null : items.reduce((s, i) => s + (i.found ?? 0), 0) },
    missing,
    adjustments: [...new Set(mine.map((a) => a.adjustmentCode))],
  };
}

// ── Stock Adjustments ───────────────────────────────────────────────────────────────────────────────────────────────

export type Reason = 'MISSING' | 'DAMAGE' | 'QUARANTINE' | 'FOUND' | 'OTHER';
export const REASON: Record<Reason, { label: string; group: ChipGroup }> = {
  MISSING: { label: 'Missing', group: 'cancelled' },
  DAMAGE: { label: 'Damaged', group: 'cancelled' },
  QUARANTINE: { label: 'Quarantine', group: 'pending' },
  FOUND: { label: 'Found / extra', group: 'released' },
  OTHER: { label: 'Other', group: 'draft' },
};
const REASON_KEYS: Record<string, Reason> = { missing: 'MISSING', damaged: 'DAMAGE', quarantine: 'QUARANTINE', found: 'FOUND', other: 'OTHER' };

export function reasonOf(l: Pick<WmsAdjustmentLine, 'qualityStatus' | 'type'>): Reason {
  if (l.qualityStatus === 'MISSING' || l.qualityStatus === 'DAMAGE' || l.qualityStatus === 'QUARANTINE') return l.qualityStatus;
  if (l.type === 'INCREASE') return 'FOUND';
  return 'OTHER';
}

export const ADJ_TABS = { waiting: 'PENDING', approved: 'APPROVED', completed: 'COMPLETE', rejected: 'REJECTED' } as const;

/** The WMS lists an adjustment once per tag; the screen shows one row per adjustment, with the lines that change stock. */
export function adjustmentRows(lines: WmsAdjustmentLine[]) {
  const groups = new Map<string, WmsAdjustmentLine[]>();
  for (const l of lines) groups.set(l.adjustmentCode, [...(groups.get(l.adjustmentCode) ?? []), l]);
  return [...groups.entries()].map(([code, all]) => {
    const first = all[0]!;
    const changing = all.filter(adjustmentChanges);
    const reasons = [...new Set(changing.map(reasonOf))];
    const st = ADJ_STATUS[first.status] ?? { label: first.status, group: 'draft' as ChipGroup, done: false };
    const items = [...new Set(changing.map((l) => l.skuCode ?? '—'))];
    return {
      id: first.stockAdjustmentId,
      code,
      date: day(first.date ?? first.createdAt),
      warehouse: first.warehouseCode ?? null,
      warehouseName: first.warehouseName ?? null,
      items,
      lineCount: all.length,
      increase: changing.filter((l) => l.type === 'INCREASE').reduce((s, l) => s + l.quantity, 0),
      decrease: changing.filter((l) => l.type === 'DECREASE').reduce((s, l) => s + l.quantity, 0),
      reasons: reasons.map((r) => ({ key: r, label: REASON[r].label, group: REASON[r].group })),
      stockTake: first.sourceStockTakeCode ?? null,
      stockTakeId: first.sourceStockTakeId ?? null,
      by: first.pic ?? null,
      status: first.status,
      statusLabel: st.label,
      statusGroup: st.group,
      lines: changing.map((l) => ({
        itemCode: l.skuCode ?? '—', itemName: l.productName ?? null, type: l.type, quantity: l.quantity, reason: REASON[reasonOf(l)].label,
        epc: l.epc ?? null, serial: l.serialNumber ?? null, rack: l.rackCode ?? l.locationName ?? null, note: adjustmentNote(l),
      })),
      kept: all.length - changing.length,
    };
  });
}

export function filterAdjustments(rows: ReturnType<typeof adjustmentRows>, f: { status?: string; reason?: string; item?: string; warehouse?: string; q?: string; dateFrom?: string; dateTo?: string }) {
  const reason = f.reason ? REASON_KEYS[f.reason] : undefined;
  const matching = rows.filter(
    (r) => (!f.warehouse || r.warehouse === f.warehouse) && (!f.item || r.items.includes(f.item)) && (!reason || r.reasons.some((x) => x.key === reason)) && text(f.q, r.code, ...r.items, r.stockTake) && inDates(r.date, f),
  );
  const counts = { all: matching.length, ...Object.fromEntries(Object.entries(ADJ_TABS).map(([tab, st]) => [tab, matching.filter((r) => r.status === st).length])) };
  const tab = f.status && f.status in ADJ_TABS ? matching.filter((r) => r.status === ADJ_TABS[f.status as keyof typeof ADJ_TABS]) : matching;
  return { rows: tab.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || b.code.localeCompare(a.code)), counts };
}
