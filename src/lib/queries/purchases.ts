import "server-only";
import { Prisma, type PurchaseOrderStatus } from "@prisma/client";
import { tenantDb, type TenantDb } from "@/lib/tenant-db";
import { memberNames } from "@/lib/queries/obras";
import { brasiliaYear2 } from "@/lib/obras/dates";
import { nextYearCode } from "@/lib/obras/code";

const dec = (v: Prisma.Decimal | null) => (v == null ? 0 : Number(v));

export type PurchaseOrderRow = {
  id: string;
  code: string | null;
  status: PurchaseOrderStatus;
  supplierName: string | null;
  total: number;
  itemCount: number;
  expectedAt: Date | null;
  createdAt: Date;
};

/** List purchase orders, optionally filtered by status. */
export async function listPurchaseOrders(organizationId: string, status?: string): Promise<PurchaseOrderRow[]> {
  const db = tenantDb(organizationId);
  const where: Prisma.PurchaseOrderWhereInput =
    status && status !== "ALL" ? { status: status as PurchaseOrderStatus } : {};

  const orders = await db.purchaseOrder.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: 500,
    select: {
      id: true,
      code: true,
      status: true,
      supplierId: true,
      total: true,
      expectedAt: true,
      createdAt: true,
      _count: { select: { items: true } },
    },
  });

  const supIds = [...new Set(orders.map((o) => o.supplierId).filter(Boolean))] as string[];
  const sups = supIds.length
    ? await db.supplier.findMany({ where: { id: { in: supIds } }, select: { id: true, name: true } })
    : [];
  const nameOf = new Map(sups.map((s) => [s.id, s.name]));

  return orders.map((o) => ({
    id: o.id,
    code: o.code,
    status: o.status,
    supplierName: o.supplierId ? nameOf.get(o.supplierId) ?? null : null,
    total: dec(o.total),
    itemCount: o._count.items,
    expectedAt: o.expectedAt,
    createdAt: o.createdAt,
  }));
}

export type PurchaseOrderItemDetail = {
  id: string;
  itemId: string | null;
  description: string;
  quantity: number;
  unitPrice: number;
  total: number;
  receivedQty: number;
  order: number;
};

/** One status change of a purchase (StatusTransition), with the approval step when it was an approval (etapa 3 §3). */
export type PurchaseHistoryRow = {
  id: string;
  from: string | null;
  to: string;
  note: string | null;
  createdAt: Date;
  userName: string | null;
  as: "manager" | "director" | null;
};

/** The approval step of a history row, from the snapshot an approval stores (etapa 3 §3). */
function approvedAs(s: Prisma.JsonValue | null): "manager" | "director" | null {
  if (!s || typeof s !== "object" || Array.isArray(s)) return null;
  const v = (s as Prisma.JsonObject).as;
  return v === "manager" || v === "director" ? v : null;
}

export type PurchaseOrderDetail = {
  id: string;
  code: string | null;
  status: PurchaseOrderStatus;
  /** +1 on every change; every action sends back the version the page showed (etapa 3 §3). */
  version: number;
  supplierId: string | null;
  supplierName: string | null;
  warehouseId: string | null;
  warehouseName: string | null;
  expectedAt: Date | null;
  notes: string | null;
  total: number;
  approvedAt: Date | null;
  orderedAt: Date | null;
  receivedAt: Date | null;
  financeEntryId: string | null;
  /** The obra this purchase belongs to (the page shows it only with the Obras screen). */
  obraId: string | null;
  /** The obra's activity (etapa 4 §1); the pages pass it only with the Obras screen. */
  activityId: string | null;
  /** The requests some of its lines came from ("Gerar compra", etapa 3 §2). */
  requests: { id: string; code: string }[];
  createdAt: Date;
  items: PurchaseOrderItemDetail[];
  history: PurchaseHistoryRow[];
};

/** A single purchase order with its lines and resolved supplier/warehouse names. */
export async function getPurchaseOrder(organizationId: string, id: string): Promise<PurchaseOrderDetail | null> {
  const db = tenantDb(organizationId);
  const o = await db.purchaseOrder.findFirst({
    where: { id },
    include: { items: { where: { organizationId }, orderBy: { order: "asc" } } },
  });
  if (!o) return null;

  const [supplier, warehouse] = await Promise.all([
    o.supplierId
      ? db.supplier.findFirst({ where: { id: o.supplierId }, select: { name: true } })
      : Promise.resolve(null),
    o.warehouseId
      ? db.warehouse.findFirst({ where: { id: o.warehouseId }, select: { name: true } })
      : Promise.resolve(null),
  ]);

  const history = await db.statusTransition.findMany({
    where: { entity: "PurchaseOrder", entityId: o.id },
    orderBy: { createdAt: "asc" },
    select: { id: true, from: true, to: true, userId: true, note: true, snapshot: true, createdAt: true },
  });
  const names = await memberNames(organizationId, history.map((h) => h.userId));
  const requestLineIds = o.items.map((i) => i.requestItemId).filter((v): v is string => v !== null);
  const requests = requestLineIds.length
    ? await db.purchaseRequest.findMany({
        where: { items: { some: { organizationId, id: { in: requestLineIds } } } },
        orderBy: { code: "asc" },
        select: { id: true, code: true },
      })
    : [];

  return {
    id: o.id,
    code: o.code,
    status: o.status,
    version: o.version,
    supplierId: o.supplierId,
    supplierName: supplier?.name ?? null,
    warehouseId: o.warehouseId,
    warehouseName: warehouse?.name ?? null,
    expectedAt: o.expectedAt,
    notes: o.notes,
    total: dec(o.total),
    approvedAt: o.approvedAt,
    orderedAt: o.orderedAt,
    receivedAt: o.receivedAt,
    financeEntryId: o.financeEntryId,
    obraId: o.obraId,
    activityId: o.activityId,
    requests,
    createdAt: o.createdAt,
    items: o.items.map((i) => ({
      id: i.id,
      itemId: i.itemId,
      description: i.description,
      quantity: dec(i.quantity),
      unitPrice: dec(i.unitPrice),
      total: dec(i.total),
      receivedQty: dec(i.receivedQty),
      order: i.order,
    })),
    history: history.map((h) => ({
      id: h.id,
      from: h.from,
      to: h.to,
      note: h.note,
      createdAt: h.createdAt,
      userName: h.userId ? (names.get(h.userId) ?? null) : null,
      as: approvedAs(h.snapshot),
    })),
  };
}

/** Suppliers + purchasable items + warehouses for the purchase form. */
export async function purchaseFormOptions(organizationId: string) {
  const db = tenantDb(organizationId);
  const [suppliers, items, warehouses] = await Promise.all([
    db.supplier.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { id: true, name: true }, take: 1000 }),
    db.supplyItem.findMany({
      where: { active: true },
      orderBy: { description: "asc" },
      select: { id: true, description: true, code: true, unit: true, lastCost: true, controlsStock: true },
      take: 2000,
    }),
    db.warehouse.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { id: true, name: true }, take: 1000 }),
  ]);
  return {
    suppliers,
    warehouses,
    items: items.map((i) => ({
      id: i.id,
      label: i.code ? `${i.code} · ${i.description}` : i.description,
      description: i.description,
      unit: i.unit,
      lastCost: i.lastCost == null ? null : Number(i.lastCost),
      controlsStock: i.controlsStock,
    })),
  };
}

export type PurchaseFormOptions = Awaited<ReturnType<typeof purchaseFormOptions>>;

/**
 * The next purchase code, "0001/26" (etapa 3, 5b): the highest of the Brasília year + 1 (nextYearCode), never a count,
 * so deleting a draft no longer makes a number come back. The year is Brasília's (the server runs in UTC: from 21:00 on
 * 31/12 it was already the next year).
 *
 * Runs inside the caller's transaction and first takes the company's code lock, so two purchases at once read the
 * highest one after the other and never pick the same number. This lock always comes LAST (after the obra's and the
 * request's): never a crossed wait. @@unique([organizationId, code]) stays as the second net (the caller tries again
 * on a P2002).
 */
export async function nextPurchaseCode(
  tx: Pick<Prisma.TransactionClient, "$queryRaw"> & Pick<TenantDb, "purchaseOrder">,
  organizationId: string,
): Promise<string> {
  await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${`purchase_code:${organizationId}`}))`;
  const yy = brasiliaYear2();
  const rows = await tx.purchaseOrder.findMany({
    where: { organizationId, code: { endsWith: `/${yy}` } },
    select: { code: true },
  });
  return nextYearCode(
    rows.map((r) => r.code ?? ""),
    yy,
  );
}
