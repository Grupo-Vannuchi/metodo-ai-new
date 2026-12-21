import "server-only";
import type { BudgetVersionStatus } from "@prisma/client";
import { tenantDb } from "@/lib/tenant-db";
import { summary, toD } from "@/lib/budget/engine";
import { AI_STAGES_MAX, aiStageItems } from "@/lib/budget/proposal-lines";

/** The AI's items for a proposal generated from a version (plan 7d, D7): its stages, read here and never sent by the
 *  client, with no price. Another company's version reads as no stage. */
export async function proposalAiStages(organizationId: string, versionId: string) {
  const db = tenantDb(organizationId);
  const where = { versionId, depth: 1 };
  const [first, count] = await Promise.all([
    db.budgetNode.findMany({ where, orderBy: { position: "asc" }, select: { name: true }, take: AI_STAGES_MAX }),
    db.budgetNode.count({ where }),
  ]);
  return aiStageItems(first, count);
}

export type ProposalBudgetInfo = {
  budgetId: string;
  code: string;
  number: number;
  status: BudgetVersionStatus;
  /** The newest approved version of the same budget above this one (plan 7d, D4). */
  newerApproved: number | null;
  /** Only for whoever has the `orcamentos` screen: never read for the others (P6). */
  money: { cost: string; price: string; bdiPct: string; taxPct: string; bdi: string; taxes: string } | null;
};

/** The "Orçamento" section of a generated proposal (spec §4). null when the version is not this company's. */
export async function proposalBudgetInfo(organizationId: string, versionId: string, withMoney: boolean): Promise<ProposalBudgetInfo | null> {
  const db = tenantDb(organizationId);
  const v = await db.budgetVersion.findFirst({
    where: { id: versionId },
    select: { number: true, status: true, budgetId: true, budget: { select: { code: true } } },
  });
  if (!v) return null;
  const newer = await db.budgetVersion.findFirst({
    where: { budgetId: v.budgetId, status: "APPROVED", number: { gt: v.number } },
    orderBy: { number: "desc" },
    select: { number: true },
  });
  let money: ProposalBudgetInfo["money"] = null;
  if (withMoney) {
    const m = await db.budgetVersion.findFirst({ where: { id: versionId }, select: { bdi: true, tax: true, totalCost: true, totalPrice: true } });
    if (m) {
      const s = summary(toD(m.totalCost), toD(m.totalPrice), toD(m.tax));
      money = { cost: s.cost.toFixed(2), price: s.price.toFixed(2), bdiPct: m.bdi.toFixed(2), taxPct: m.tax.toFixed(2), bdi: s.bdi.toFixed(2), taxes: s.taxes.toFixed(2) };
    }
  }
  return { budgetId: v.budgetId, code: v.budget.code, number: v.number, status: v.status, newerApproved: newer?.number ?? null, money };
}

/** The proposals of these versions, by version (the budget page's "Abrir proposta"). */
export async function proposalsOfVersions(organizationId: string, versionIds: string[]) {
  if (versionIds.length === 0) return new Map<string, { id: string; code: string | null }>();
  const rows = await tenantDb(organizationId).proposal.findMany({
    where: { budgetVersionId: { in: versionIds } },
    select: { id: true, code: true, budgetVersionId: true },
  });
  return new Map(rows.map((p) => [p.budgetVersionId!, { id: p.id, code: p.code }]));
}
