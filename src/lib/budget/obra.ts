import "server-only";
import type { Prisma } from "@prisma/client";
import { tenantDb } from "@/lib/tenant-db";
import { TooLarge, fits, toD } from "@/lib/budget/engine";
import { SCHEDULE_MAX_DEPTH, SCHEDULE_MAX_ITEMS } from "@/lib/obras/schedule";
import { budgetSchedule, isScheduleLevel, ScheduleMismatch, type BudgetScheduleItem } from "@/lib/budget/obra-schedule";
import { isObraClosed, replaceObraSchedule, type ReplaceScheduleError } from "@/lib/obras/schedule-replace";
import { CONTRACT_VALUE_MAX } from "@/lib/validations/obra";
import { lockObraSchedule } from "@/lib/queries/obra-activities";
import { lockObraContract } from "@/lib/obras/contract";

export type BudgetObraError = "not_found" | "not_approved" | "invalid" | "limit" | "too_large" | "mismatch";

/** An approved version's schedule, ready to write (spec §5.2; plan 7e). */
export type BudgetScheduleSource = {
  versionId: string;
  budgetId: string;
  level: number;
  items: BudgetScheduleItem[];
  /** The sale price: the new obra's contract value (decision 12). */
  totalPrice: string;
  /** How many nodes were read (only down to the level, A2): the measure prints it (plan 7e, B3). */
  read: number;
};

/** How many nodes each version has at each depth: one groupBy for all the versions asked (plan 7e, D9). */
export async function versionDepthCounts(
  organizationId: string,
  versionIds: readonly string[],
): Promise<Map<string, { depth: number; count: number }[]>> {
  const out = new Map<string, { depth: number; count: number }[]>();
  if (versionIds.length === 0) return out;
  const rows = await tenantDb(organizationId).budgetNode.groupBy({
    by: ["versionId", "depth"],
    where: { versionId: { in: [...versionIds] } },
    _count: { _all: true },
  });
  for (const r of rows) {
    const list = out.get(r.versionId) ?? [];
    list.push({ depth: r.depth, count: r._count._all });
    out.set(r.versionId, list);
  }
  return out;
}

/**
 * The schedule of an APPROVED version of this company at `level` (spec §5.2; plan 7e, D1, D2, A2, A6): the level
 * checked and the items recounted here (never the client's), then only the nodes down to the level are read (a group
 * at the level brings its stored Σ: never the 5,000 lines). A sum that does not close is a bug: logged, "mismatch".
 */
export async function budgetScheduleSource(
  organizationId: string,
  versionId: string,
  level: unknown,
): Promise<{ ok: true; source: BudgetScheduleSource } | { ok: false; error: BudgetObraError }> {
  if (!isScheduleLevel(level)) return { ok: false, error: "invalid" };
  const db = tenantDb(organizationId);
  const version = await db.budgetVersion.findFirst({
    where: { id: versionId },
    select: { id: true, budgetId: true, status: true, totalCost: true, totalPrice: true },
  });
  if (!version) return { ok: false, error: "not_found" };
  if (version.status !== "APPROVED") return { ok: false, error: "not_approved" };
  const counts = (await versionDepthCounts(organizationId, [version.id])).get(version.id) ?? [];
  if (counts.reduce((s, c) => (c.depth <= level ? s + c.count : s), 0) > SCHEDULE_MAX_ITEMS) {
    return { ok: false, error: "limit" };
  }
  const nodes = await db.budgetNode.findMany({
    where: { versionId: version.id, depth: { lte: level } },
    select: { id: true, parentId: true, position: true, depth: true, kind: true, code: true, name: true, totalCost: true },
  });
  try {
    const items = budgetSchedule(
      nodes.map((n) => ({ ...n, totalCost: n.totalCost.toFixed(2) })),
      level,
      version.totalCost.toFixed(2),
    );
    return {
      ok: true,
      source: {
        versionId: version.id,
        budgetId: version.budgetId,
        level,
        items,
        totalPrice: version.totalPrice.toFixed(2),
        read: nodes.length,
      },
    };
  } catch (e) {
    if (e instanceof TooLarge) return { ok: false, error: "too_large" };
    if (e instanceof ScheduleMismatch) {
      console.error("[orcamentos] budget schedule mismatch", version.id, e.message);
      return { ok: false, error: "mismatch" };
    }
    throw e;
  }
}

/** The activities by level, as importSchedule writes them: ids made here, undated, the planned value as text. */
export function scheduleRows(
  items: readonly BudgetScheduleItem[],
  organizationId: string,
  obraId: string,
): Prisma.ObraActivityCreateManyInput[][] {
  const ids = new Map(items.map((it) => [it.key, crypto.randomUUID()]));
  const levels: Prisma.ObraActivityCreateManyInput[][] = Array.from({ length: SCHEDULE_MAX_DEPTH }, () => []);
  for (const it of items) {
    levels[it.depth - 1].push({
      id: ids.get(it.key)!,
      organizationId,
      obraId,
      parentId: it.parentKey === null ? null : ids.get(it.parentKey)!,
      position: it.position,
      name: it.name,
      startDate: null,
      endDate: null,
      budget: it.budget,
    });
  }
  return levels;
}

export type BudgetToObraResult =
  | { ok: true; obraId: string; budgetId: string; count: number }
  | { ok: false; error: BudgetObraError | ReplaceScheduleError | "closed" | "has_contract" };

/**
 * "Virar previsto" into an existing obra (spec §5.2; plan 7e, D6): the source first, then the obra (this company's,
 * not DONE nor ARCHIVED); in one transaction the shared schedule write (the obra's lock and its refusals) and, on
 * success, the link and, only when asked, the contract value = the version's sale price. With setContract and an obra
 * with a contract: has_contract, before anything (contratos §4.2; plan 8a, D13).
 */
export async function budgetToObra(
  organizationId: string,
  versionId: string,
  obraId: string,
  level: unknown,
  opts: { replace: boolean; setContract: boolean },
): Promise<BudgetToObraResult> {
  const src = await budgetScheduleSource(organizationId, versionId, level);
  if (!src.ok) return src;
  const db = tenantDb(organizationId);
  const obra = await db.obra.findFirst({ where: { id: obraId }, select: { id: true, status: true } });
  if (!obra) return { ok: false, error: "not_found" };
  if (isObraClosed(obra.status)) return { ok: false, error: "closed" };
  const price = toD(src.source.totalPrice);
  if (opts.setContract && !fits(price, toD(CONTRACT_VALUE_MAX))) return { ok: false, error: "too_large" };
  const levels = scheduleRows(src.source.items, organizationId, obra.id);
  return db.$transaction(async (tx): Promise<BudgetToObraResult> => {
    if (opts.setContract) {
      // Contratos §4.2 (plan 8a, D13): the schedule's lock, then the contract's (the order of every path that takes
      // both; replaceObraSchedule takes the schedule's again, which a transaction may). With a contract the value is
      // the contract's: refused before anything is written.
      await lockObraSchedule(tx, organizationId, obra.id);
      await lockObraContract(tx, organizationId, obra.id);
      const contract = await tx.obraContract.findFirst({ where: { organizationId, obraId: obra.id }, select: { id: true } });
      if (contract) return { ok: false, error: "has_contract" };
    }
    const out = await replaceObraSchedule(tx, organizationId, obra.id, levels, opts.replace);
    if (!out.ok) return out;
    await tx.obra.updateMany({
      where: { id: obra.id, organizationId },
      data: { budgetVersionId: src.source.versionId, ...(opts.setContract ? { contractValue: price.toFixed(2) } : {}) },
    });
    return { ok: true, obraId: obra.id, budgetId: src.source.budgetId, count: src.source.items.length };
  });
}

/**
 * A new obra with its schedule from the budget (plan 7e, D7): one transaction, so a failure leaves neither. `data` is
 * what createObra writes today, its code included (createObra retries a P2002 on it).
 */
export async function insertObraWithSchedule(
  organizationId: string,
  data: Omit<Prisma.ObraUncheckedCreateInput, "budgetVersionId">,
  source: BudgetScheduleSource,
): Promise<{ id: string }> {
  return tenantDb(organizationId).$transaction(async (tx) => {
    const obra = await tx.obra.create({ data: { ...data, budgetVersionId: source.versionId }, select: { id: true } });
    for (const level of scheduleRows(source.items, organizationId, obra.id)) {
      if (level.length > 0) await tx.obraActivity.createMany({ data: level });
    }
    return obra;
  });
}
