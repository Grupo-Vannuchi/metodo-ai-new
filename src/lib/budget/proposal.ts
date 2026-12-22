import "server-only";
import { Prisma } from "@prisma/client";
import { tenantDb } from "@/lib/tenant-db";
import { takeProposalNumber } from "@/lib/crm/proposal-code";
import { getBudgetTree } from "@/lib/queries/budget-tree";
import { TooLarge } from "@/lib/budget/engine";
import { NODE_TX } from "@/lib/budget/nodes";
import { proposalLines, type ProposalLevel } from "@/lib/budget/proposal-lines";
import { crmClient, type CrmLinkKind } from "@/lib/budget/crm-links";

export type { CrmLinkKind };

export type GenerateProposalResult =
  | { ok: true; proposalId: string; code: string | null; budgetId: string; created: boolean; dropped: CrmLinkKind[] }
  | { ok: false; error: "not_found" | "not_approved" | "too_large" };

/** The items go in batches (plan 7d, D3): one createMany of 5,000 rows would be one statement of ~45 thousand
 *  parameters. */
const ITEM_BATCH = 1_000;

/**
 * "Gerar proposta" (spec §4; plan 7d): the CRM proposal of an APPROVED version, in draft, at the chosen level, with
 * the sale price only (P6). The lines are made before the transaction (a refusal takes no number); one transaction
 * takes the number (takeProposalNumber, the same lock as "Nova proposta") and writes the proposal and its items. One
 * proposal per version: the existing one is returned (`created: false`), also to the second of two clicks at once
 * (the unique index, D2).
 */
export async function generateProposal(
  organizationId: string,
  userId: string,
  versionId: string,
  level: ProposalLevel,
): Promise<GenerateProposalResult> {
  const db = tenantDb(organizationId);
  const version = await db.budgetVersion.findFirst({
    where: { id: versionId },
    select: {
      status: true,
      totalPrice: true,
      budget: { select: { id: true, title: true, opportunityId: true, companyId: true, contactId: true, clientName: true } },
    },
  });
  if (!version) return { ok: false, error: "not_found" };
  if (version.status !== "APPROVED") return { ok: false, error: "not_approved" };
  const budgetId = version.budget.id;
  const existing = () => db.proposal.findFirst({ where: { budgetVersionId: versionId }, select: { id: true, code: true } });
  const found = await existing();
  if (found) return { ok: true, proposalId: found.id, code: found.code, budgetId, created: false, dropped: [] };
  const tree = await getBudgetTree(organizationId, versionId);
  if (!tree) return { ok: false, error: "not_found" };
  let lines: ReturnType<typeof proposalLines>;
  try {
    lines = proposalLines(tree.nodes, level, version.totalPrice.toFixed(2));
  } catch (e) {
    if (e instanceof TooLarge) return { ok: false, error: "too_large" };
    throw e;
  }
  const { client, dropped } = await crmClient(organizationId, version.budget);
  try {
    const made = await db.$transaction(async (tx) => {
      const { seqYear, seqNumber, code } = await takeProposalNumber(tx, organizationId);
      const proposal = await tx.proposal.create({
        data: {
          organizationId,
          code,
          seqYear,
          seqNumber,
          title: version.budget.title,
          budgetVersionId: versionId,
          ...client,
          discount: 0,
          subtotal: lines.total,
          total: lines.total,
          ownerId: userId,
          createdById: userId,
        },
        select: { id: true, code: true },
      });
      for (let i = 0; i < lines.items.length; i += ITEM_BATCH) {
        await tx.proposalItem.createMany({
          data: lines.items.slice(i, i + ITEM_BATCH).map((it, j) => ({ organizationId, proposalId: proposal.id, ...it, order: i + j })),
        });
      }
      return proposal;
    }, NODE_TX);
    return { ok: true, proposalId: made.id, code: made.code, budgetId, created: true, dropped };
  } catch (e) {
    // Two clicks at once (D2): the unique index stops the second, which answers with the first's.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      const first = await existing();
      if (first) return { ok: true, proposalId: first.id, code: first.code, budgetId, created: false, dropped: [] };
    }
    throw e;
  }
}
