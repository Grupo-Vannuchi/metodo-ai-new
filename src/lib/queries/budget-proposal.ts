import "server-only";
import { tenantDb } from "@/lib/tenant-db";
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
