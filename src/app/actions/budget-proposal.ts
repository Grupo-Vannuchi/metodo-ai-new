"use server";

import { revalidatePath } from "next/cache";
import { getOrgContext } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { generateProposal, type GenerateProposalResult } from "@/lib/budget/proposal";
import { PROPOSAL_LEVELS, type ProposalLevel } from "@/lib/budget/proposal-lines";

export type GenerateProposalActionResult =
  | GenerateProposalResult
  | { ok: false; error: "unauthorized" | "invalid" | "unknown" };

const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 64;
const isLevel = (v: unknown): v is ProposalLevel => typeof v === "string" && (PROPOSAL_LEVELS as readonly string[]).includes(v);

/** "Gerar proposta" (spec §4): the budget's screen and the CRM's proposals, each with its module (guide 04: an action
 *  is callable by its id without loading the page). */
export async function generateProposalAction(versionId: unknown, level: unknown): Promise<GenerateProposalActionResult> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "orcamentos") || !canUseScreen(ctx, "proposals")) return { ok: false, error: "unauthorized" };
  if (!isId(versionId)) return { ok: false, error: "not_found" };
  if (!isLevel(level)) return { ok: false, error: "invalid" };
  try {
    const r = await generateProposal(ctx.organizationId, ctx.userId, versionId, level);
    if (r.ok) {
      revalidatePath(`/app/orcamentos/${r.budgetId}`);
      revalidatePath("/app/proposals");
    }
    return r;
  } catch (error) {
    console.error("[orcamentos] generate proposal failed", versionId, error);
    return { ok: false, error: "unknown" };
  }
}
