import "server-only";
import { tenantDb } from "@/lib/tenant-db";
import { PIPELINE_ORDER, STAGE_ORDER } from "@/lib/crm/stages";
import { closedIn } from "@/lib/crm/closed-in";
import { brasiliaMonthStart, brasiliaYearStart } from "@/lib/obras/dates";

export type SalesPeriod = "30D" | "MONTH" | "YEAR" | "ALL";

export type SalesReport = {
  won: number;
  lost: number;
  canceled: number;
  /** Deals the company itself declined (did not bid or go on). Not a loss: out of the win rate. */
  declined: number;
  /** won / (won + lost) — cancellations don't count as a competitive loss. */
  winRate: number;
  wonValue: number;
  /** Average won-deal value. */
  avgTicket: number;
  /** Average days from creation to close, over won deals that have a close date. */
  avgCycleDays: number | null;
  /** Why deals were lost, canceled or declined, by `outcomeReason`, most frequent first. */
  lossReasons: { reason: string; count: number }[];
  /** Current open pipeline, by stage — where deals sit right now. */
  funnel: { id: string; name: string; count: number; value: number }[];
};

/**
 * Inclusive lower bound for the period, or null for "all time". The month and the year are Brasília's: the server runs
 * in UTC, and from 21:00 on the last day it would already count the next month.
 */
export function rangeStart(period: SalesPeriod, now: Date = new Date()): Date | null {
  if (period === "30D") return new Date(now.getTime() - 30 * 86_400_000);
  if (period === "MONTH") return brasiliaMonthStart(now);
  if (period === "YEAR") return brasiliaYearStart(now);
  return null;
}

const DAY = 86_400_000;

/**
 * Win/loss analytics over a period. Reads scoped to the org via `tenantDb`. A deal counts in the period it closed
 * (closedIn). With `pipelineId` of this company, the closed deals and the open snapshot are that funnel's; without it
 * (or with an id that is not this company's), the closed deals are every funnel's and the snapshot is the default one.
 */
export async function getSalesReport(
  organizationId: string,
  period: SalesPeriod,
  pipelineId?: string | null,
): Promise<SalesReport> {
  const db = tenantDb(organizationId);
  const start = rangeStart(period);

  // The funnel only filters once found in this company: the raw id never becomes a filter.
  const scope = pipelineId ? await db.pipeline.findFirst({ where: { id: pipelineId }, select: { id: true } }) : null;
  const closedWhere = { ...(start ? closedIn({ gte: start }) : {}), ...(scope ? { pipelineId: scope.id } : {}) };

  const pipeline =
    scope ??
    (await db.pipeline.findFirst({ where: { isDefault: true }, orderBy: PIPELINE_ORDER, select: { id: true } })) ??
    (await db.pipeline.findFirst({ orderBy: PIPELINE_ORDER, select: { id: true } }));

  const [wonOpps, lost, canceled, declined, lossGroups, stages, openGroups] = await Promise.all([
    db.opportunity.findMany({
      where: { status: "WON", ...closedWhere },
      select: { value: true, createdAt: true, closedAt: true, updatedAt: true },
    }),
    db.opportunity.count({ where: { status: "LOST", ...closedWhere } }),
    db.opportunity.count({ where: { status: "CANCELED", ...closedWhere } }),
    db.opportunity.count({ where: { status: "DECLINED", ...closedWhere } }),
    db.opportunity.groupBy({
      by: ["outcomeReason"],
      where: { status: { in: ["LOST", "CANCELED", "DECLINED"] }, outcomeReason: { not: null }, ...closedWhere },
      _count: { _all: true },
    }),
    pipeline
      ? db.stage.findMany({ where: { pipelineId: pipeline.id }, orderBy: STAGE_ORDER, select: { id: true, name: true } })
      : [],
    pipeline
      ? db.opportunity.groupBy({
          by: ["stageId"],
          where: { pipelineId: pipeline.id, status: "OPEN" },
          _count: { _all: true },
          _sum: { value: true },
        })
      : [],
  ]);

  const won = wonOpps.length;
  const wonValue = wonOpps.reduce((a, o) => a + Number(o.value), 0);
  const avgTicket = won > 0 ? wonValue / won : 0;

  const cycles = wonOpps
    .map((o) => {
      const end = o.closedAt ?? o.updatedAt;
      return end ? (new Date(end).getTime() - new Date(o.createdAt).getTime()) / DAY : null;
    })
    .filter((d): d is number => d !== null && d >= 0);
  const avgCycleDays = cycles.length ? Math.round(cycles.reduce((a, d) => a + d, 0) / cycles.length) : null;

  const winRate = won + lost > 0 ? won / (won + lost) : 0;

  const lossReasons = lossGroups
    .map((g) => ({ reason: (g.outcomeReason ?? "").trim() || "—", count: g._count._all }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  const byStage = new Map(openGroups.map((g) => [g.stageId, { count: g._count._all, value: Number(g._sum.value ?? 0) }]));
  const funnel = stages.map((s) => {
    const d = byStage.get(s.id) ?? { count: 0, value: 0 };
    return { id: s.id, name: s.name, count: d.count, value: d.value };
  });

  return { won, lost, canceled, declined, winRate, wonValue, avgTicket, avgCycleDays, lossReasons, funnel };
}
