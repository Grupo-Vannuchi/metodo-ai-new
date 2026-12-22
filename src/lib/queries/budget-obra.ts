import "server-only";
import { tenantDb } from "@/lib/tenant-db";
import { versionDepthCounts } from "@/lib/budget/obra";
import { scheduleLevels, type ScheduleLevelPlan } from "@/lib/budget/obra-schedule";

/** The most obras the destination list shows besides the opportunity's (plan 7e, D9). */
export const OBRA_TARGETS_MAX = 300;

/** The cut levels of each version (plan 7e, D9): one groupBy for all of them. */
export async function versionLevelPlans(
  organizationId: string,
  versionIds: readonly string[],
): Promise<Map<string, ScheduleLevelPlan>> {
  const counts = await versionDepthCounts(organizationId, versionIds);
  return new Map(versionIds.map((id) => [id, scheduleLevels(counts.get(id) ?? [])]));
}

export type ObraTarget = { id: string; code: string; name: string; sameOpportunity: boolean; contractValue: string | null };

/**
 * The obras a version may become the planned value of (spec §5.2; plan 7e, D9): ACTIVE or PAUSED, the budget's
 * opportunity's first, then the newest (up to OBRA_TARGETS_MAX). At most three reads.
 */
export async function obraTargets(organizationId: string, budgetId: string): Promise<ObraTarget[]> {
  const db = tenantDb(organizationId);
  const budget = await db.budget.findFirst({ where: { id: budgetId }, select: { opportunityId: true } });
  if (!budget) return [];
  const select = { id: true, code: true, name: true, contractValue: true } as const;
  const open = { status: { in: ["ACTIVE", "PAUSED"] as ("ACTIVE" | "PAUSED")[] } };
  const opp = budget.opportunityId;
  const same = opp
    ? await db.obra.findMany({ where: { ...open, opportunityId: opp }, orderBy: [{ createdAt: "desc" }, { id: "asc" }], select })
    : [];
  // A bare NOT leaves out the obras without an opportunity (SQL NULL): they are "the others" too.
  const others = await db.obra.findMany({
    where: { ...open, ...(opp ? { OR: [{ opportunityId: null }, { NOT: { opportunityId: opp } }] } : {}) },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    take: OBRA_TARGETS_MAX,
    select,
  });
  const row = (r: (typeof others)[number], sameOpportunity: boolean): ObraTarget => ({
    id: r.id,
    code: r.code,
    name: r.name,
    sameOpportunity,
    contractValue: r.contractValue?.toFixed(2) ?? null,
  });
  return [...same.map((r) => row(r, true)), ...others.map((r) => row(r, false))];
}

export type LinkedObra = { id: string; code: string; name: string };

/** "Previsto em" (plan 7e, E2): the obras each version is the planned value of, archived too. One read. */
export async function obrasOfVersions(
  organizationId: string,
  versionIds: readonly string[],
): Promise<Map<string, LinkedObra[]>> {
  const out = new Map<string, LinkedObra[]>();
  if (versionIds.length === 0) return out;
  const rows = await tenantDb(organizationId).obra.findMany({
    where: { budgetVersionId: { in: [...versionIds] } },
    orderBy: { code: "asc" },
    select: { id: true, code: true, name: true, budgetVersionId: true },
  });
  for (const r of rows) {
    const list = out.get(r.budgetVersionId!) ?? [];
    list.push({ id: r.id, code: r.code, name: r.name });
    out.set(r.budgetVersionId!, list);
  }
  return out;
}

/** "Previsto do orçamento X vN" on the obra (plan 7e, D10): the version by tenantDb; its budget's code through it. */
export async function obraBudgetSource(
  organizationId: string,
  versionId: string,
): Promise<{ budgetId: string; code: string; number: number } | null> {
  const v = await tenantDb(organizationId).budgetVersion.findFirst({
    where: { id: versionId },
    select: { number: true, budget: { select: { id: true, code: true } } },
  });
  return v ? { budgetId: v.budget.id, code: v.budget.code, number: v.number } : null;
}
