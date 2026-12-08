/**
 * The obra's cost (etapa 4 §2), pure (no server-only): check:obras, the query and the Custos tab use it.
 * - Planned: an item's budget (none, 0); a group, the sum of the items below it; "Sem atividade", 0.
 * - Committed: purchases in PURCHASE_COMMITTED_STATUSES not posted to Finance (financeEntryId null), by their total,
 *   plus the obra's expenses to pay (PENDING).
 * - Spent: the obra's expenses paid (SETTLED).
 * Each real counts once: a posted purchase leaves the sum and its expense takes its place. A value without an
 * activity, or whose id is not an item without children of this schedule (deleted elsewhere, of another obra, or
 * turned into a group), goes to "Sem atividade"; the total is the items plus "Sem atividade". Income never counts
 * (etapa 5). The query already reads only what counts; the rules are applied here again, so they are tested here.
 * Every amount becomes cents once, as it comes in, and only integers are summed.
 */
import { PURCHASE_COMMITTED_STATUSES, type PurchaseStatusKey } from "@/lib/supplies/purchase-status";
import type { ScheduleKind } from "@/lib/obras/schedule";

/** What the cost needs of a schedule line (a ScheduleRow fits), in display order: a group's items follow it. */
export type CostScheduleRow = {
  id: string;
  code: string;
  name: string;
  depth: number;
  kind: ScheduleKind;
  budget: number | null;
};
export type CostPurchase = {
  status: PurchaseStatusKey;
  financeEntryId: string | null;
  activityId: string | null;
  total: number;
};
export type CostExpense = {
  type: "INCOME" | "EXPENSE";
  status: "PENDING" | "SETTLED";
  activityId: string | null;
  amount: number;
};
/** In cents. usedPercent: (committed + spent) ÷ planned as a whole %, null without a planned value. */
export type CostNumbers = {
  planned: number;
  committed: number;
  spent: number;
  balance: number;
  usedPercent: number | null;
};
export type CostItems<P, E> = { purchases: P[]; expenses: E[] };
export type CostLine<P, E> = CostNumbers &
  CostItems<P, E> & { id: string; code: string; name: string; depth: number; kind: ScheduleKind };
export type ObraCost<P, E> = { lines: CostLine<P, E>[]; none: CostNumbers & CostItems<P, E>; total: CostNumbers };

/** Reais to cents, rounded once: 0.29 * 100 is 28.999… in floats. */
export const toCents = (reais: number): number => Math.round(reais * 100);

export function costNumbers(planned: number, committed: number, spent: number): CostNumbers {
  const used = committed + spent;
  return {
    planned,
    committed,
    spent,
    balance: planned - used,
    usedPercent: planned > 0 ? Math.round((used * 100) / planned) : null,
  };
}

type Bucket<P, E> = { committed: number; spent: number } & CostItems<P, E>;
const bucket = <P, E>(): Bucket<P, E> => ({ committed: 0, spent: 0, purchases: [], expenses: [] });

export function obraCost<P extends CostPurchase, E extends CostExpense>(
  rows: readonly CostScheduleRow[],
  purchases: readonly P[],
  expenses: readonly E[],
): ObraCost<P, E> {
  // An item without children takes values (an activity, and an undated one: spec §3); a group only sums.
  const own = new Map(rows.filter((r) => r.kind !== "group").map((r) => [r.id, bucket<P, E>()]));
  const none = bucket<P, E>();
  const of = (activityId: string | null) => (activityId === null ? undefined : own.get(activityId)) ?? none;

  for (const p of purchases) {
    if (!PURCHASE_COMMITTED_STATUSES.includes(p.status) || p.financeEntryId !== null) continue;
    const b = of(p.activityId);
    b.committed += toCents(p.total);
    b.purchases.push(p);
  }
  for (const e of expenses) {
    if (e.type !== "EXPENSE") continue;
    const b = of(e.activityId);
    if (e.status === "SETTLED") b.spent += toCents(e.amount);
    else b.committed += toCents(e.amount);
    b.expenses.push(e);
  }

  const planned = (r: CostScheduleRow) => toCents(r.budget ?? 0);
  const lines = rows.map((r, i): CostLine<P, E> => {
    const head = { id: r.id, code: r.code, name: r.name, depth: r.depth, kind: r.kind };
    const b = own.get(r.id);
    if (b) return { ...head, ...costNumbers(planned(r), b.committed, b.spent), purchases: b.purchases, expenses: b.expenses };
    // A group: the items without children below it (the rows after it, until one at its depth or above).
    let p = 0;
    let c = 0;
    let s = 0;
    for (let j = i + 1; j < rows.length && rows[j].depth > r.depth; j++) {
      const k = own.get(rows[j].id);
      if (!k) continue;
      p += planned(rows[j]);
      c += k.committed;
      s += k.spent;
    }
    return { ...head, ...costNumbers(p, c, s), purchases: [], expenses: [] };
  });

  let p = 0;
  let c = none.committed;
  let s = none.spent;
  for (const r of rows) {
    const k = own.get(r.id);
    if (!k) continue;
    p += planned(r);
    c += k.committed;
    s += k.spent;
  }
  return {
    lines,
    none: { ...costNumbers(0, none.committed, none.spent), purchases: none.purchases, expenses: none.expenses },
    total: costNumbers(p, c, s),
  };
}
