import { takeYearlyNumber, type YearlyNumberTx } from "@/lib/crm/yearly-number";

/** "0007/26": the number with 4 digits and the two-digit year. Pure: the check script imports it. */
export function opportunityCode(seqNumber: number, seqYear: number): string {
  return `${String(seqNumber).padStart(4, "0")}/${String(seqYear).slice(-2)}`;
}

/**
 * What the helper needs from a transaction: the raw query (for the lock) and the opportunity's findFirst. Structural,
 * so both the raw client's transaction (createOpportunity, the WhatsApp agent) and tenantDb's (contacts-to-funnel) fit.
 */
type OpportunityCodeTx = YearlyNumberTx & {
  opportunity: {
    findFirst: (args: {
      where: { organizationId: string; pipelineId: string; seqYear: number };
      orderBy: { seqNumber: "desc" };
      select: { seqNumber: true };
    }) => PromiseLike<{ seqNumber: number | null } | null>;
  };
};

/**
 * The next number of an opportunity in a FUNNEL (pipeline), in the Brasília year: the highest of that funnel and year
 * + 1, never a count (the boss's ask, 08/12/2026: "cada número de oportunidade deve ser sequencial para cada funil").
 *
 * The lock, the Brasília year and the highest + 1 come from takeYearlyNumber (src/lib/crm/yearly-number.ts), inside the
 * caller's transaction. A batch (contacts-to-funnel) numbers first, first + 1, … inside the same transaction, still
 * holding the lock. The lock key is the funnel alone: the year only decides where the count restarts.
 *
 * No unique index backs it: moving an opportunity to another funnel keeps its code (it is its identity, already quoted
 * in proposals and messages), so the destination counts the number brought in and goes on from the highest. A funnel
 * that already has numbers this year goes on from its highest; a new year starts each funnel at 1. `now` exists for the
 * check (scripts/check-opportunity-code-db.ts); the app never passes it.
 */
export async function takeOpportunityNumbers(
  tx: OpportunityCodeTx,
  organizationId: string,
  pipelineId: string,
  now: Date = new Date(),
): Promise<{ seqYear: number; first: number }> {
  return takeYearlyNumber(
    tx,
    `opp_code:${organizationId}:${pipelineId}`,
    async (seqYear) =>
      (
        await tx.opportunity.findFirst({
          where: { organizationId, pipelineId, seqYear },
          orderBy: { seqNumber: "desc" },
          select: { seqNumber: true },
        })
      )?.seqNumber ?? null,
    now,
  );
}
