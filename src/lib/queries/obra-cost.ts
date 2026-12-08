import "server-only";
import { tenantDb } from "@/lib/tenant-db";
import { brasiliaDay } from "@/lib/obras/dates";
import { buildSchedule } from "@/lib/obras/schedule";
import { obraCost, type CostNumbers, type ObraCost } from "@/lib/obras/cost";
import { PURCHASE_COMMITTED_STATUSES, type PurchaseStatusKey } from "@/lib/supplies/purchase-status";
import { readActivityRecords } from "@/lib/queries/obra-activities";

export type CostPurchaseRow = {
  id: string;
  code: string | null;
  status: PurchaseStatusKey;
  financeEntryId: string | null;
  activityId: string | null;
  total: number;
  supplierName: string | null;
};
export type CostExpenseRow = {
  id: string;
  type: "INCOME" | "EXPENSE";
  status: "PENDING" | "SETTLED";
  activityId: string | null;
  amount: number;
  description: string;
  dueDate: Date;
};
export type ObraCostView = ObraCost<CostPurchaseRow, CostExpenseRow> & { hasSchedule: boolean };

/**
 * What the obra's cost is computed from (etapa 4 §2), each model read on its own by tenantDb (no nested to-one
 * select, guide 03): the schedule, the obra's purchases that commit and are not posted yet (newest first), and its
 * expenses (latest due first). No `take` on the money: a cut would give a wrong total in silence.
 */
async function readCostInputs(organizationId: string, obraId: string) {
  const db = tenantDb(organizationId);
  const [records, purchases, expenses] = await Promise.all([
    readActivityRecords(db, organizationId, obraId),
    db.purchaseOrder.findMany({
      where: { obraId, status: { in: PURCHASE_COMMITTED_STATUSES }, financeEntryId: null },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { id: true, code: true, status: true, financeEntryId: true, activityId: true, total: true, supplierId: true },
    }),
    db.financeEntry.findMany({
      where: { obraId, type: "EXPENSE" },
      orderBy: [{ dueDate: "desc" }, { id: "desc" }],
      select: { id: true, type: true, status: true, activityId: true, amount: true, description: true, dueDate: true },
    }),
  ]);
  return {
    db,
    rows: buildSchedule(records, brasiliaDay()),
    purchases: purchases.map((p) => ({ ...p, total: Number(p.total) })),
    expenses: expenses.map((e) => ({ ...e, amount: Number(e.amount) })),
  };
}

/** The Geral's "Custo" card (spec §3): the obra's totals. Only for whoever has the finance screen (the page decides). */
export async function obraCostTotal(organizationId: string, obraId: string): Promise<CostNumbers> {
  const { rows, purchases, expenses } = await readCostInputs(organizationId, obraId);
  return obraCost(rows, purchases, expenses).total;
}

/**
 * The Custos tab (spec §3): every line with what makes it up. The supplier's name is read apart, by `id in`. Only
 * for whoever has the finance screen (the page decides): it shows the code, the supplier, the status and the total of
 * the purchases not posted yet, never their lines nor unit prices (spec §4).
 */
export async function obraCostView(organizationId: string, obraId: string): Promise<ObraCostView> {
  const { db, rows, purchases, expenses } = await readCostInputs(organizationId, obraId);
  const supplierIds = [...new Set(purchases.map((p) => p.supplierId).filter((v): v is string => v !== null))];
  const suppliers = supplierIds.length
    ? await db.supplier.findMany({ where: { id: { in: supplierIds } }, select: { id: true, name: true } })
    : [];
  const names = new Map(suppliers.map((s) => [s.id, s.name]));
  const withNames: CostPurchaseRow[] = purchases.map(({ supplierId, ...p }) => ({
    ...p,
    supplierName: supplierId ? (names.get(supplierId) ?? null) : null,
  }));
  return { ...obraCost(rows, withNames, expenses), hasSchedule: rows.length > 0 };
}
