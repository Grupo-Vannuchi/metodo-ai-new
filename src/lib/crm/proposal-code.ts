import { takeYearlyNumber, type YearlyNumberTx } from "@/lib/crm/yearly-number";

/** "PROP-0007/26": the number with 4 digits and the two-digit year. Pure: the check script imports it. */
export function proposalCode(seqNumber: number, seqYear: number): string {
  return `PROP-${String(seqNumber).padStart(4, "0")}/${String(seqYear).slice(-2)}`;
}

/** The transaction's raw query (for the lock) and the proposal's findFirst. Structural, like the opportunity's. */
type ProposalCodeTx = YearlyNumberTx & {
  proposal: {
    findFirst: (args: {
      where: { organizationId: string; seqYear: number };
      orderBy: { seqNumber: "desc" };
      select: { seqNumber: true };
    }) => PromiseLike<{ seqNumber: number | null } | null>;
  };
};

/**
 * The number and code of a new proposal: the highest of the company in the Brasília year + 1, under the company's lock
 * (`prop_code:<org>`), inside the transaction that creates the proposal. Every path that creates a proposal calls it:
 * the "Nova proposta" and the one from a template (src/app/actions/proposals.ts) and, when it comes, the Orçamentos
 * "Gerar proposta", inside its own transaction.
 *
 * Unlike the opportunity, a proposal never moves to another sequence, so the unique index (organizationId, seqYear,
 * seqNumber) backs the lock: a future path that forgets it fails instead of repeating a number. Old proposals without
 * seqYear (NULL) neither count nor collide. `now` exists for the check (scripts/check-proposal-code-db.ts); the app
 * never passes it.
 */
export async function takeProposalNumber(
  tx: ProposalCodeTx,
  organizationId: string,
  now: Date = new Date(),
): Promise<{ seqYear: number; seqNumber: number; code: string }> {
  const { seqYear, first } = await takeYearlyNumber(
    tx,
    `prop_code:${organizationId}`,
    async (year) =>
      (
        await tx.proposal.findFirst({
          where: { organizationId, seqYear: year },
          orderBy: { seqNumber: "desc" },
          select: { seqNumber: true },
        })
      )?.seqNumber ?? null,
    now,
  );
  return { seqYear, seqNumber: first, code: proposalCode(first, seqYear) };
}
