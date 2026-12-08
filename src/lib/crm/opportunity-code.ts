import { brasiliaYear } from "@/lib/obras/dates";

/** "0007/26": the number with 4 digits and the two-digit year. Pure: the check script imports it. */
export function opportunityCode(seqNumber: number, seqYear: number): string {
  return `${String(seqNumber).padStart(4, "0")}/${String(seqYear).slice(-2)}`;
}

/**
 * What the helper needs from a transaction: the raw query (for the lock) and the opportunity's findFirst. Structural,
 * so both the raw client's transaction (createOpportunity, the WhatsApp agent) and tenantDb's (contacts-to-funnel) fit.
 */
type OpportunityCodeTx = {
  $queryRaw: (query: TemplateStringsArray, ...values: unknown[]) => PromiseLike<unknown>;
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
 * Runs inside the caller's transaction and first takes the funnel's lock, so two creations at once read the highest
 * one after the other and never take the same number. A batch (contacts-to-funnel) numbers first, first + 1, … inside
 * the same transaction, still holding the lock. The lock key is the funnel alone: the year only decides where the
 * count restarts.
 *
 * No unique index backs it: moving an opportunity to another funnel keeps its code (it is its identity, already quoted
 * in proposals and messages), so the destination counts the number brought in and goes on from the highest. A funnel
 * that already has numbers this year goes on from its highest; a new year starts each funnel at 1. The year is
 * Brasília's: the server runs in UTC, and from 21:00 on 31/12 it was already the next year. `now` exists for the
 * check (scripts/check-opportunity-code-db.ts); the app never passes it.
 */
export async function takeOpportunityNumbers(
  tx: OpportunityCodeTx,
  organizationId: string,
  pipelineId: string,
  now: Date = new Date(),
): Promise<{ seqYear: number; first: number }> {
  await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${`opp_code:${organizationId}:${pipelineId}`}))`;
  const seqYear = brasiliaYear(now);
  const last = await tx.opportunity.findFirst({
    where: { organizationId, pipelineId, seqYear },
    orderBy: { seqNumber: "desc" },
    select: { seqNumber: true },
  });
  return { seqYear, first: (last?.seqNumber ?? 0) + 1 };
}
