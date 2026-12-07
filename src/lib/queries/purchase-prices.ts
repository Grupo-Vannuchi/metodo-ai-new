import "server-only";
import type { Prisma } from "@prisma/client";
import { tenantDb, type TenantDb } from "@/lib/tenant-db";
import { brasiliaDay } from "@/lib/obras/dates";
import { PURCHASE_PRICED_STATUSES } from "@/lib/supplies/purchase-status";
import {
  PRICE_HINTS,
  PRICE_ORDER,
  PRICE_ROWS_SHOWN,
  priceLinesWhere,
  priceSummary,
  type PriceFilter,
  type PriceHint,
  type PriceSummary,
} from "@/lib/supplies/price-history";

export type PriceRow = {
  /** The purchase line. */
  id: string;
  purchaseId: string;
  code: string | null;
  approvedAt: Date | null;
  supplier: string | null;
  quantity: number;
  unitPrice: number;
  /** Only with `withObra` (the Obras screen); otherwise not even read. */
  obra: { id: string; label: string } | null;
};

export type PriceHistory = {
  item: { id: string; label: string; unit: string | null };
  rows: PriceRow[];
  /** Every line of the period, the ones beyond the rows shown included. */
  total: number;
  summary: PriceSummary | null;
};

const itemLabel = (i: { code: string | null; description: string }) =>
  i.code ? `${i.code} · ${i.description}` : i.description;

/**
 * The newest `take` price lines. The purchase, the supplier and the obra are read apart with `id in` (a nested
 * to-one select takes no company filter, guia 03); the obra only with `withObra`.
 */
async function readPriceRows(
  db: TenantDb,
  where: Prisma.PurchaseOrderItemWhereInput,
  take: number,
  withObra: boolean,
): Promise<PriceRow[]> {
  const lines = await db.purchaseOrderItem.findMany({
    where,
    orderBy: PRICE_ORDER,
    take,
    select: { id: true, purchaseOrderId: true, quantity: true, unitPrice: true },
  });
  if (lines.length === 0) return [];
  const purchases = await db.purchaseOrder.findMany({
    where: { id: { in: [...new Set(lines.map((l) => l.purchaseOrderId))] } },
    select: { id: true, code: true, approvedAt: true, supplierId: true, obraId: true },
  });
  const supplierIds = [...new Set(purchases.flatMap((p) => (p.supplierId ? [p.supplierId] : [])))];
  const obraIds = withObra ? [...new Set(purchases.flatMap((p) => (p.obraId ? [p.obraId] : [])))] : [];
  const [suppliers, obras] = await Promise.all([
    supplierIds.length
      ? db.supplier.findMany({ where: { id: { in: supplierIds } }, select: { id: true, name: true } })
      : Promise.resolve([]),
    obraIds.length
      ? db.obra.findMany({ where: { id: { in: obraIds } }, select: { id: true, code: true, name: true } })
      : Promise.resolve([]),
  ]);
  const purchaseById = new Map(purchases.map((p) => [p.id, p]));
  const supplierName = new Map(suppliers.map((s) => [s.id, s.name]));
  const obraLabel = new Map(obras.map((o) => [o.id, `${o.code} · ${o.name}`]));
  return lines.map((l) => {
    const p = purchaseById.get(l.purchaseOrderId);
    const label = p?.obraId ? obraLabel.get(p.obraId) : undefined;
    return {
      id: l.id,
      purchaseId: l.purchaseOrderId,
      code: p?.code ?? null,
      approvedAt: p?.approvedAt ?? null,
      supplier: p?.supplierId ? (supplierName.get(p.supplierId) ?? null) : null,
      quantity: Number(l.quantity),
      unitPrice: Number(l.unitPrice),
      obra: label && p?.obraId ? { id: p.obraId, label } : null,
    };
  });
}

/**
 * The prices screen (etapa 3 §4): null when the item is not this company's. Up to 200 lines, newest approval first;
 * the lowest, the highest and the count come from an aggregate with the same filter, over the whole period. The rows
 * and the aggregate are two statements: under READ COMMITTED a transaction would not make them one snapshot either,
 * and a purchase approved in between only shows on the next load.
 */
export async function priceHistory(
  organizationId: string,
  f: PriceFilter,
  opts: { withObra: boolean },
): Promise<PriceHistory | null> {
  const db = tenantDb(organizationId);
  const item = await db.supplyItem.findFirst({
    where: { id: f.itemId },
    select: { id: true, code: true, description: true, unit: true },
  });
  if (!item) return null;
  const where = priceLinesWhere(organizationId, f);
  const [rows, agg] = await Promise.all([
    readPriceRows(db, where, PRICE_ROWS_SHOWN, opts.withObra),
    db.purchaseOrderItem.aggregate({
      where,
      _count: { _all: true },
      _min: { unitPrice: true },
      _max: { unitPrice: true },
    }),
  ]);
  const total = agg._count._all;
  return {
    item: { id: item.id, label: itemLabel(item), unit: item.unit },
    rows,
    total,
    summary: priceSummary(rows[0]?.unitPrice, {
      count: total,
      min: agg._min.unitPrice == null ? null : Number(agg._min.unitPrice),
      max: agg._max.unitPrice == null ? null : Number(agg._max.unitPrice),
    }),
  };
}

/** The last 3 prices paid for an item, for the purchase form (etapa 3 §4): never the obra. */
export async function recentItemPrices(organizationId: string, itemId: string): Promise<PriceHint[]> {
  const where = priceLinesWhere(organizationId, { itemId, from: null, to: null, supplierId: null });
  const rows = await readPriceRows(tenantDb(organizationId), where, PRICE_HINTS, false);
  return rows.map((r) => ({
    day: r.approvedAt ? brasiliaDay(r.approvedAt) : null,
    supplier: r.supplier,
    unitPrice: r.unitPrice,
  }));
}

/** The items with at least one price paid (active or not; above 0, as priceLinesWhere), for the screen's select. */
export async function pricedItemOptions(organizationId: string): Promise<{ id: string; label: string }[]> {
  const db = tenantDb(organizationId);
  const groups = await db.purchaseOrderItem.groupBy({
    by: ["itemId"],
    where: {
      organizationId,
      itemId: { not: null },
      unitPrice: { gt: 0 },
      purchaseOrder: { is: { organizationId, status: { in: PURCHASE_PRICED_STATUSES } } },
    },
  });
  const ids = groups.flatMap((g) => (g.itemId ? [g.itemId] : []));
  if (ids.length === 0) return [];
  const items = await db.supplyItem.findMany({
    where: { id: { in: ids } },
    orderBy: { description: "asc" },
    select: { id: true, code: true, description: true },
    take: 2000,
  });
  return items.map((i) => ({ id: i.id, label: itemLabel(i) }));
}

/** Every supplier of the company (inactive too: an old price may be theirs), for the screen's filter. */
export async function priceSupplierOptions(organizationId: string): Promise<{ id: string; name: string }[]> {
  return tenantDb(organizationId).supplier.findMany({
    orderBy: { name: "asc" },
    select: { id: true, name: true },
    take: 1000,
  });
}
