import "server-only";
import { tenantDb } from "@/lib/tenant-db";
import { versionDepthCounts } from "@/lib/budget/obra";
import { cutName, scheduleLevels, type ScheduleLevelPlan } from "@/lib/budget/obra-schedule";
import { crmClient } from "@/lib/budget/crm-links";
import { fits, toD } from "@/lib/budget/engine";
import { CONTRACT_VALUE_MAX, OBRA_NAME_MAX } from "@/lib/validations/obra";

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

export type ObraTarget = {
  id: string;
  code: string;
  name: string;
  sameOpportunity: boolean;
  contractValue: string | null;
  /** The obra has a contract (contratos §4.2): its value is the contract's; the panel hides the box. */
  hasContract: boolean;
};

/**
 * The obras a version may become the planned value of (spec §5.2; plan 7e, D9): ACTIVE or PAUSED, the budget's
 * opportunity's first, then the newest (up to OBRA_TARGETS_MAX). At most four reads.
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
  const ids = [...same, ...others].map((r) => r.id);
  const withContract = new Set(
    ids.length > 0
      ? (await db.obraContract.findMany({ where: { obraId: { in: ids } }, select: { obraId: true } })).map((c) => c.obraId)
      : [],
  );
  const row = (r: (typeof others)[number], sameOpportunity: boolean): ObraTarget => ({
    id: r.id,
    code: r.code,
    name: r.name,
    sameOpportunity,
    contractValue: r.contractValue?.toFixed(2) ?? null,
    hasContract: withContract.has(r.id),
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

export type BudgetObraPrefill =
  | {
      ok: true;
      versionId: string;
      level: number;
      items: number;
      cuts: boolean;
      code: string;
      number: number;
      /** The budget's title cut to OBRA_NAME_MAX (cutName, B6): the new obra's name. */
      name: string;
      links: { opportunityId: string | null; companyId: string | null; contactId: string | null };
      price: string;
      /** Within the obra form's contract ceiling: otherwise the field opens empty, with a notice. */
      priceFits: boolean;
    }
  | { ok: false; code: string; number: number };

/**
 * `?orcamento=&nivel=` of the new obra page (spec §5.2; plan 7e, D7, A7): null for anything that is not an approved
 * version of this company (the page ignores the parameter). The level asked when it fits, else the default; nothing
 * fits → `ok: false` (no money). The links that still exist (crmClient, as the generated proposal).
 */
export async function budgetObraPrefill(
  organizationId: string,
  versionId: string,
  nivel: string | undefined,
): Promise<BudgetObraPrefill | null> {
  if (versionId.length === 0 || versionId.length > 64) return null;
  const v = await tenantDb(organizationId).budgetVersion.findFirst({
    where: { id: versionId },
    select: {
      id: true,
      status: true,
      number: true,
      totalPrice: true,
      budget: { select: { code: true, title: true, opportunityId: true, companyId: true, contactId: true, clientName: true } },
    },
  });
  if (!v || v.status !== "APPROVED") return null;
  const plan = scheduleLevels((await versionDepthCounts(organizationId, [v.id])).get(v.id) ?? []);
  const asked = nivel !== undefined && /^[0-9]$/.test(nivel) ? Number(nivel) : null;
  const option =
    plan.options.find((o) => o.level === asked && o.fits) ?? plan.options.find((o) => o.level === plan.defaultLevel);
  if (!option) return { ok: false, code: v.budget.code, number: v.number };
  const { client } = await crmClient(organizationId, v.budget);
  return {
    ok: true,
    versionId: v.id,
    level: option.level,
    items: option.items,
    cuts: option.cuts,
    code: v.budget.code,
    number: v.number,
    name: cutName(v.budget.title, OBRA_NAME_MAX),
    links: { opportunityId: client.opportunityId, companyId: client.companyId, contactId: client.contactId },
    price: v.totalPrice.toFixed(2),
    priceFits: fits(toD(v.totalPrice), toD(CONTRACT_VALUE_MAX)),
  };
}
