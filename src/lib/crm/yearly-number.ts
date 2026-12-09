import { brasiliaYear } from "@/lib/obras/dates";

/** What the helper needs from a transaction: the raw query, for the lock. Structural: any Prisma transaction fits. */
export type YearlyNumberTx = {
  $queryRaw: (query: TemplateStringsArray, ...values: unknown[]) => PromiseLike<unknown>;
};

/**
 * The next number of a yearly sequence (the opportunity code "0007/26", the proposal code "PROP-0007/26"): the highest
 * of the sequence in the Brasília year + 1, never a count. Runs inside the caller's transaction and first takes the
 * sequence's lock (`lockKey`), so two creations at once read the highest one after the other and never take the same
 * number. A batch numbers first, first + 1, … in the same transaction, still holding the lock. The year is Brasília's:
 * the server runs in UTC, and from 21:00 on 31/12 it was already the next year. `lastInYear` reads the highest number of
 * that year in the caller's table. `now` exists for the checks; the app never passes it.
 */
export async function takeYearlyNumber(
  tx: YearlyNumberTx,
  lockKey: string,
  lastInYear: (seqYear: number) => PromiseLike<number | null>,
  now: Date = new Date(),
): Promise<{ seqYear: number; first: number }> {
  await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${lockKey}))`;
  const seqYear = brasiliaYear(now);
  return { seqYear, first: ((await lastInYear(seqYear)) ?? 0) + 1 };
}
