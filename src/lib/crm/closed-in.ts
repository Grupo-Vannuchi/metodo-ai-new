import type { Prisma } from "@prisma/client";
import { instantFilter, type PeriodRange } from "@/lib/dashboard-range";

/**
 * "Closed in the period" for won, lost, canceled and declined deals: by `closedAt`, which the status change writes
 * (src/app/actions/opportunities.ts), and by `updatedAt` only for deals closed before that field existed. Filtering
 * by `updatedAt` alone put an old sale back into this month whenever someone edited it.
 *
 * Returns an `OR`: spread it into a `where` that has no other `OR` (or put it inside an `AND`).
 */
export function closedIn(range: { gte?: Date; lt?: Date }): Prisma.OpportunityWhereInput {
  return { OR: [{ closedAt: range }, { closedAt: null, updatedAt: range }] };
}

/** closedIn for a dashboard interval (gte inclusive, lt exclusive), or no filter when both sides are open ("Tudo"). */
export function closedInPeriod(range: PeriodRange): Prisma.OpportunityWhereInput {
  const r = instantFilter(range);
  return r ? closedIn(r) : {};
}

/** The day a closed deal counts at, by the same rule as closedIn. */
export function closedDate(o: { closedAt: Date | null; updatedAt: Date }): Date {
  return o.closedAt ?? o.updatedAt;
}
