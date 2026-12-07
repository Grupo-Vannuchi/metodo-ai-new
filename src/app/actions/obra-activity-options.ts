"use server";

import { getOrgContext } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { costActivityOptions, type ActivityOption } from "@/lib/queries/obra-activities";

export type ActivityOptionsResult =
  | { ok: true; options: ActivityOption[] }
  | { ok: false; error: "unauthorized" | "invalid" | "unknown" };

/**
 * The "Atividade" list of a purchase or a finance entry when the obra changes (etapa 4 §1): the activities with dates of
 * that obra. Only with the Obras screen (the field's rule). Another company's obra gives [] (tenantDb).
 */
export async function obraActivityOptions(obraId: unknown): Promise<ActivityOptionsResult> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "obras")) return { ok: false, error: "unauthorized" };
  if (typeof obraId !== "string" || !obraId || obraId.length > 64) return { ok: false, error: "invalid" };
  try {
    return { ok: true, options: await costActivityOptions(ctx.organizationId, obraId) };
  } catch (error) {
    console.error("[obras] activity options failed", error);
    return { ok: false, error: "unknown" };
  }
}
