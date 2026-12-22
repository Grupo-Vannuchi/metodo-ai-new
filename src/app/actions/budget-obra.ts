"use server";

import { revalidatePath } from "next/cache";
import { getOrgContext, hasRole } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { budgetToObra, type BudgetToObraResult } from "@/lib/budget/obra";

export type BudgetToObraActionResult =
  | BudgetToObraResult
  | { ok: false; error: "unauthorized" | "forbidden" | "unknown" };

const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 64;

/**
 * "Virar previsto da obra" into an existing obra (spec §5.2; plan 7e, A6): the screens obras AND orcamentos, each
 * with its module (guide 04: an action is callable by its id), then OWNER/ADMIN, as createObra and importSchedule.
 * The level is checked and recounted by budgetToObra.
 */
export async function budgetToObraAction(
  versionId: unknown,
  obraId: unknown,
  level: unknown,
  replace: unknown,
  setContract: unknown,
): Promise<BudgetToObraActionResult> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "obras") || !canUseScreen(ctx, "orcamentos")) return { ok: false, error: "unauthorized" };
  if (!hasRole(ctx.role, "ADMIN")) return { ok: false, error: "forbidden" };
  if (!isId(versionId) || !isId(obraId)) return { ok: false, error: "not_found" };
  try {
    const r = await budgetToObra(ctx.organizationId, versionId, obraId, level, {
      replace: replace === true,
      setContract: setContract === true,
    });
    if (r.ok) {
      revalidatePath(`/app/obras/${r.obraId}`);
      revalidatePath(`/app/orcamentos/${r.budgetId}`);
    }
    return r;
  } catch (error) {
    console.error("[orcamentos] budget to obra failed", versionId, error);
    return { ok: false, error: "unknown" };
  }
}
