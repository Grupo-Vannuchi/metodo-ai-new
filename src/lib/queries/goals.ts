import "server-only";
import { tenantDb } from "@/lib/tenant-db";
import { listTeamMembers } from "@/lib/queries/team-chat";
import { closedIn } from "@/lib/crm/closed-in";
import { brasiliaMonth, monthStartInstant, shiftMonth } from "@/lib/obras/dates";

export type GoalRow = {
  userId: string;
  name: string;
  avatarUrl: string | null;
  target: number;
  achieved: number;
};

/** Current month as "YYYY-MM", in Brasília (the server runs in UTC). */
export function currentMonth(now: Date = new Date()): string {
  return brasiliaMonth(now);
}

/** The month's instants in Brasília: from 00:00 of day 1 to 00:00 of day 1 of the next. `month` must be real (isMonth). */
function monthRange(month: string): { start: Date; end: Date } {
  return { start: monthStartInstant(month), end: monthStartInstant(shiftMonth(month, 1)) };
}

/**
 * Each member's monthly target vs. what they've actually won that month.
 * "Achieved" = Σ value of WON opportunities they own that closed in the month.
 */
export async function getGoals(organizationId: string, month: string): Promise<GoalRow[]> {
  const db = tenantDb(organizationId);
  const { start, end } = monthRange(month);

  const [members, goals, won] = await Promise.all([
    listTeamMembers(organizationId),
    db.goal.findMany({ where: { month }, select: { userId: true, targetValue: true } }),
    db.opportunity.groupBy({
      by: ["ownerId"],
      // Closed in the month (closedAt; updatedAt only for deals closed before it existed), every funnel.
      where: { status: "WON", ownerId: { not: null }, ...closedIn({ gte: start, lt: end }) },
      _sum: { value: true },
    }),
  ]);

  const targetByUser = new Map(goals.map((g) => [g.userId, Number(g.targetValue)]));
  const wonByUser = new Map(won.map((w) => [w.ownerId as string, Number(w._sum.value ?? 0)]));

  return members.map((m) => ({
    userId: m.userId,
    name: m.name,
    avatarUrl: m.avatarUrl,
    target: targetByUser.get(m.userId) ?? 0,
    achieved: wonByUser.get(m.userId) ?? 0,
  }));
}
