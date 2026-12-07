import "server-only";
import type { Prisma, PurchaseOrderStatus, PurchaseRequestStatus } from "@prisma/client";
import { tenantDb, type TenantDb } from "@/lib/tenant-db";
import { brasiliaDay, dateToDay } from "@/lib/obras/dates";
import { buildSchedule } from "@/lib/obras/schedule";
import { readActivityRecords } from "@/lib/queries/obra-activities";
import { memberNames } from "@/lib/queries/obras";
import { requestSituation, type RequestFilter, type RequestSituation } from "@/lib/supplies/purchase-request";

export const REQUESTS_PAGE_SIZE = 50;

/**
 * Serializes every change to one request (etapa 3 §1): edit, cancel, refuse, close and "Gerar compra" take it first in
 * their transaction, and only then read the request. With the obra's lock too (edit with an activity), the obra's comes
 * FIRST (lockObraSchedule, then this one): never a crossed wait.
 */
export async function lockPurchaseRequest(
  tx: Pick<Prisma.TransactionClient, "$queryRaw">,
  organizationId: string,
  id: string,
): Promise<void> {
  // `SELECT 1 FROM` avoids returning a void column (as lockObraSchedule).
  await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${`purchase_request:${organizationId}:${id}`}))`;
}

/**
 * The request lines already in a purchase (§2), read from the purchase lines that point at them, with the company
 * filter (never through a nested include). A canceled purchase gave its lines back (its cancel clears the link), so a
 * line found here is always in a purchase that is not canceled.
 */
export async function boughtLineIds(
  client: Pick<TenantDb, "purchaseOrderItem">,
  organizationId: string,
  lineIds: readonly string[],
): Promise<Set<string>> {
  if (lineIds.length === 0) return new Set();
  const rows = await client.purchaseOrderItem.findMany({
    where: { organizationId, requestItemId: { in: [...lineIds] } },
    select: { requestItemId: true },
  });
  return new Set(rows.map((r) => r.requestItemId).filter((v): v is string => v !== null));
}

export type RequestRow = {
  id: string;
  code: string;
  title: string;
  situation: RequestSituation;
  bought: number;
  total: number;
  /** @db.Date: UTC midnight of the Brasília day (formatDay). */
  neededBy: Date | null;
  createdAt: Date;
  createdByName: string | null;
  /** Only for a viewer with the Obras screen; null otherwise (not even the id leaves the server). */
  obra: { id: string; label: string } | null;
};

type RowRecord = {
  id: string;
  code: string;
  title: string;
  status: PurchaseRequestStatus;
  obraId: string;
  neededBy: Date | null;
  createdAt: Date;
  createdById: string | null;
  items: { id: string }[];
};

function rowSelect(organizationId: string) {
  return {
    id: true,
    code: true,
    title: true,
    status: true,
    obraId: true,
    neededBy: true,
    createdAt: true,
    createdById: true,
    items: { where: { organizationId }, select: { id: true } },
  } satisfies Prisma.PurchaseRequestSelect;
}

async function obraLabels(db: TenantDb, ids: readonly string[]): Promise<Map<string, string>> {
  const uniq = [...new Set(ids)];
  if (uniq.length === 0) return new Map();
  const rows = await db.obra.findMany({ where: { id: { in: uniq } }, select: { id: true, code: true, name: true } });
  return new Map(rows.map((o) => [o.id, `${o.code} · ${o.name}`]));
}

async function toRows(db: TenantDb, organizationId: string, rows: RowRecord[], withObra: boolean): Promise<RequestRow[]> {
  const [bought, names, obras] = await Promise.all([
    boughtLineIds(
      db,
      organizationId,
      rows.flatMap((r) => r.items.map((i) => i.id)),
    ),
    memberNames(
      organizationId,
      rows.map((r) => r.createdById),
    ),
    withObra
      ? obraLabels(
          db,
          rows.map((r) => r.obraId),
        )
      : Promise.resolve(new Map<string, string>()),
  ]);
  return rows.map((r) => {
    const c = { bought: r.items.filter((i) => bought.has(i.id)).length, total: r.items.length };
    return {
      id: r.id,
      code: r.code,
      title: r.title,
      situation: requestSituation(r.status, c),
      ...c,
      neededBy: r.neededBy,
      createdAt: r.createdAt,
      createdByName: r.createdById ? (names.get(r.createdById) ?? null) : null,
      obra: withObra ? { id: r.obraId, label: obras.get(r.obraId) ?? "—" } : null,
    };
  });
}

/**
 * The Compras tab of the obra (§2): its requests, newest first, at most 200 (no paging, like the other tabs). No value
 * anywhere: a request never has R$.
 */
export async function listObraRequests(organizationId: string, obraId: string): Promise<RequestRow[]> {
  const db = tenantDb(organizationId);
  const rows = await db.purchaseRequest.findMany({
    where: { obraId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 200,
    select: rowSelect(organizationId),
  });
  return toRows(db, organizationId, rows, false);
}

/** Where each filter of the Suprimentos list lands (§2). PENDING and FULFILLED look at the lines' links. */
function filterWhere(organizationId: string, f: RequestFilter): Prisma.PurchaseRequestWhereInput {
  const free: Prisma.PurchaseRequestItemWhereInput = { organizationId, purchase: { is: null } };
  switch (f) {
    case "PENDING":
      return { status: "OPEN", items: { some: free } };
    case "FULFILLED":
      return { status: "OPEN", items: { none: free } };
    case "ALL":
      return {};
    default:
      return { status: f };
  }
}

export type RequestPage = { rows: RequestRow[]; total: number; page: number; pages: number };

/**
 * The Suprimentos list (§2): newest first, 50 per page, by situation and, only for a viewer with the Obras screen, by
 * obra. The obra of each row only with `withObra` (the 3b rule).
 */
export async function listPurchaseRequests(
  organizationId: string,
  opts: { filter: RequestFilter; obraId: string | null; page: number; withObra: boolean },
): Promise<RequestPage> {
  const db = tenantDb(organizationId);
  const where: Prisma.PurchaseRequestWhereInput = {
    ...filterWhere(organizationId, opts.filter),
    ...(opts.withObra && opts.obraId ? { obraId: opts.obraId } : {}),
  };
  const total = await db.purchaseRequest.count({ where });
  const pages = Math.max(1, Math.ceil(total / REQUESTS_PAGE_SIZE));
  const page = Math.min(Math.max(1, Math.trunc(opts.page) || 1), pages);
  const rows = await db.purchaseRequest.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: (page - 1) * REQUESTS_PAGE_SIZE,
    take: REQUESTS_PAGE_SIZE,
    select: rowSelect(organizationId),
  });
  return { rows: await toRows(db, organizationId, rows, opts.withObra), total, page, pages };
}

/**
 * The obra's open requests, for its Geral (etapa 3 §4): stored OPEN with a line still to buy, the same rule as the
 * "A comprar" filter (a fulfilled request is not open).
 */
export async function countOpenObraRequests(organizationId: string, obraId: string): Promise<number> {
  return tenantDb(organizationId).purchaseRequest.count({
    where: { ...filterWhere(organizationId, "PENDING"), obraId },
  });
}

/** The obras that have requests, for the list's obra filter (only for a viewer with the Obras screen). */
export async function requestObraOptions(organizationId: string): Promise<{ id: string; label: string }[]> {
  const rows = await tenantDb(organizationId).obra.findMany({
    where: { purchaseRequests: { some: { organizationId } } },
    orderBy: { code: "desc" },
    select: { id: true, code: true, name: true },
    take: 500,
  });
  return rows.map((o) => ({ id: o.id, label: `${o.code} · ${o.name}` }));
}

export type RequestLineDetail = {
  id: string;
  position: number;
  description: string;
  quantity: number;
  unit: string | null;
  /** The purchase this line went to (§2), or null while it is free. */
  purchase: { id: string; code: string | null; status: PurchaseOrderStatus } | null;
};

export type RequestHistoryRow = {
  id: string;
  from: string | null;
  to: string;
  note: string | null;
  createdAt: Date;
  userName: string | null;
};

export type PurchaseRequestDetail = {
  id: string;
  code: string;
  title: string;
  status: PurchaseRequestStatus;
  situation: RequestSituation;
  bought: number;
  total: number;
  /** +1 on every change; every action sends back the version the page showed. */
  version: number;
  /** The obra and the activity only with `withObra`; null otherwise (not even the ids leave the server). */
  obraId: string | null;
  obraLabel: string | null;
  activityId: string | null;
  activityLabel: string | null;
  /** "AAAA-MM-DD". */
  neededBy: string | null;
  notes: string | null;
  createdById: string | null;
  createdByName: string | null;
  createdAt: Date;
  items: RequestLineDetail[];
  history: RequestHistoryRow[];
};

/**
 * One request with its lines (each with the purchase it went to), the history and, only with `withObra`, the obra and
 * the activity with today's code in the schedule.
 */
export async function getPurchaseRequest(
  organizationId: string,
  id: string,
  opts: { withObra: boolean },
): Promise<PurchaseRequestDetail | null> {
  const db = tenantDb(organizationId);
  const r = await db.purchaseRequest.findFirst({
    where: { id },
    select: {
      id: true,
      code: true,
      title: true,
      status: true,
      version: true,
      obraId: true,
      activityId: true,
      neededBy: true,
      notes: true,
      createdById: true,
      createdAt: true,
      items: {
        where: { organizationId },
        orderBy: { position: "asc" },
        select: { id: true, position: true, description: true, quantity: true, unit: true },
      },
    },
  });
  if (!r) return null;
  const [links, history] = await Promise.all([
    db.purchaseOrderItem.findMany({
      where: { requestItemId: { in: r.items.map((i) => i.id) } },
      select: { requestItemId: true, purchaseOrderId: true },
    }),
    db.statusTransition.findMany({
      where: { entity: "PurchaseRequest", entityId: r.id },
      orderBy: { createdAt: "asc" },
      select: { id: true, from: true, to: true, userId: true, note: true, createdAt: true },
    }),
  ]);
  // The purchases apart, through tenantDb: a nested to-one select takes no company filter (the getRdoView lesson).
  const orderIds = [...new Set(links.map((l) => l.purchaseOrderId))];
  const orders = orderIds.length
    ? await db.purchaseOrder.findMany({
        where: { id: { in: orderIds } },
        select: { id: true, code: true, status: true },
      })
    : [];
  const orderById = new Map(orders.map((o) => [o.id, o]));
  const byLine = new Map<string, { id: string; code: string | null; status: PurchaseOrderStatus }>();
  for (const l of links) {
    const o = orderById.get(l.purchaseOrderId);
    if (l.requestItemId && o) byLine.set(l.requestItemId, o);
  }
  const names = await memberNames(organizationId, [r.createdById, ...history.map((h) => h.userId)]);
  const c = { bought: r.items.filter((i) => byLine.has(i.id)).length, total: r.items.length };

  let obraLabel: string | null = null;
  let activityLabel: string | null = null;
  if (opts.withObra) {
    const [obra, records] = await Promise.all([
      db.obra.findFirst({ where: { id: r.obraId }, select: { code: true, name: true } }),
      r.activityId ? readActivityRecords(db, organizationId, r.obraId) : Promise.resolve([]),
    ]);
    obraLabel = obra ? `${obra.code} · ${obra.name}` : null;
    const row = r.activityId ? buildSchedule(records, brasiliaDay()).find((x) => x.id === r.activityId) : undefined;
    activityLabel = row ? `${row.code} ${row.name}` : null;
  }

  return {
    id: r.id,
    code: r.code,
    title: r.title,
    status: r.status,
    situation: requestSituation(r.status, c),
    ...c,
    version: r.version,
    obraId: opts.withObra ? r.obraId : null,
    obraLabel,
    activityId: opts.withObra ? r.activityId : null,
    activityLabel,
    neededBy: r.neededBy ? dateToDay(r.neededBy) : null,
    notes: r.notes,
    createdById: r.createdById,
    createdByName: r.createdById ? (names.get(r.createdById) ?? null) : null,
    createdAt: r.createdAt,
    items: r.items.map((i) => {
      const p = byLine.get(i.id);
      return {
        id: i.id,
        position: i.position,
        description: i.description,
        quantity: Number(i.quantity),
        unit: i.unit,
        purchase: p ? { id: p.id, code: p.code, status: p.status } : null,
      };
    }),
    history: history.map((h) => ({
      id: h.id,
      from: h.from,
      to: h.to,
      note: h.note,
      createdAt: h.createdAt,
      userName: h.userId ? (names.get(h.userId) ?? null) : null,
    })),
  };
}

/** The activities a request may point at (§1): items WITH dates of the obra, never a group nor an undated item. */
export async function requestActivityOptions(
  organizationId: string,
  obraId: string,
): Promise<{ id: string; label: string }[]> {
  const records = await readActivityRecords(tenantDb(organizationId), organizationId, obraId);
  return buildSchedule(records, brasiliaDay())
    .filter((r) => r.kind === "activity")
    .map((r) => ({ id: r.id, label: `${r.code} ${r.name}` }));
}

export type ObraPurchaseRow = {
  id: string;
  code: string | null;
  status: PurchaseOrderStatus;
  supplierName: string | null;
  expectedAt: Date | null;
  /** Only when asked (supplies or OWNER/ADMIN, §2); absent otherwise, so it never leaves the server. */
  total?: number;
};

/** The obra's purchases (from a request or made directly with the obra), newest first, at most 200. */
export async function obraPurchases(
  organizationId: string,
  obraId: string,
  opts: { withTotal: boolean },
): Promise<ObraPurchaseRow[]> {
  const db = tenantDb(organizationId);
  const rows = await db.purchaseOrder.findMany({
    where: { obraId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 200,
    select: { id: true, code: true, status: true, supplierId: true, expectedAt: true, total: true },
  });
  const supplierIds = [...new Set(rows.map((r) => r.supplierId).filter((v): v is string => v !== null))];
  const suppliers = supplierIds.length
    ? await db.supplier.findMany({ where: { id: { in: supplierIds } }, select: { id: true, name: true } })
    : [];
  const names = new Map(suppliers.map((s) => [s.id, s.name]));
  return rows.map((r) => ({
    id: r.id,
    code: r.code,
    status: r.status,
    supplierName: r.supplierId ? (names.get(r.supplierId) ?? null) : null,
    expectedAt: r.expectedAt,
    ...(opts.withTotal ? { total: Number(r.total) } : {}),
  }));
}

/** The active suppliers, for "Gerar compra". */
export async function requestSupplierOptions(organizationId: string): Promise<{ id: string; name: string }[]> {
  return tenantDb(organizationId).supplier.findMany({
    where: { active: true },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
    take: 1000,
  });
}
