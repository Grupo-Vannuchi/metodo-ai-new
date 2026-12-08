import "server-only";
import { tenantDb } from "@/lib/tenant-db";
import { PIPELINE_ORDER, STAGE_ORDER } from "@/lib/crm/stages";
import { closedIn } from "@/lib/crm/closed-in";
import { ALL_FUNNELS } from "@/lib/dashboard-funnel";
import { rangeStart, type SalesPeriod } from "@/lib/queries/sales-report";

export type StageInsight = {
  id: string;
  name: string;
  probability: number;
  count: number;
  value: number;
};

export type DashboardInsights = {
  pipeline: {
    /** Open now (the period does not change them). */
    openCount: number;
    openValue: number;
    /** Σ value × stage.probability — the forecast. */
    weightedValue: number;
    /** Every stage holding an open deal is at 0%: the forecast is not set up, which is not the same as R$ 0. */
    forecastUnset: boolean;
    /** Closed in the period (closedIn). */
    wonCount: number;
    wonValue: number;
    lostCount: number;
  };
  crm: { companies: number; contacts: number };
  campaigns: { sentMonth: number };
};

export type DashboardFunnel = {
  /** The funnel shown, or null for "Geral" (every funnel). Always one of `pipelines`. */
  pipelineId: string | null;
  /** This company's funnels, in order. */
  pipelines: { id: string; name: string }[];
};

/**
 * The funnel the dashboard (and its pie route) shows. `requested` is the ?funnel= of the URL or, without it, the
 * dashboard_funnel cookie. "all", nothing, or an id that is not one of this company's funnels gives "Geral": the
 * requested id is only compared with the funnels read by tenantDb, never used as a filter itself.
 */
export async function resolveDashboardFunnel(
  organizationId: string,
  requested?: string | null,
): Promise<DashboardFunnel> {
  const pipelines = await tenantDb(organizationId).pipeline.findMany({
    orderBy: PIPELINE_ORDER,
    select: { id: true, name: true },
  });
  const chosen = requested && requested !== ALL_FUNNELS ? pipelines.find((p) => p.id === requested) : undefined;
  return { pipelineId: chosen?.id ?? null, pipelines };
}

function startOfMonth(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), 1);
}

type Db = ReturnType<typeof tenantDb>;

/** The stages, in order, with the count and value of their OPEN opportunities: one funnel's, or every funnel's (null). */
async function stageInsights(db: Db, pipelineId: string | null): Promise<StageInsight[]> {
  const scope = pipelineId ? { pipelineId } : {};
  const [stages, grouped] = await Promise.all([
    db.stage.findMany({
      where: scope,
      orderBy: STAGE_ORDER,
      select: { id: true, name: true, probability: true },
    }),
    db.opportunity.groupBy({
      by: ["stageId"],
      where: { ...scope, status: "OPEN" },
      _count: { _all: true },
      _sum: { value: true },
    }),
  ]);
  const byStage = new Map(
    grouped.map((g) => [g.stageId, { count: g._count._all, value: Number(g._sum.value ?? 0) }]),
  );
  return stages.map((s) => {
    const d = byStage.get(s.id) ?? { count: 0, value: 0 };
    return { id: s.id, name: s.name, probability: s.probability, count: d.count, value: d.value };
  });
}

export type FunnelChart =
  /** One funnel: a bar per stage. */
  | { kind: "stages"; pipelineId: string; stages: StageInsight[] }
  /** "Geral" with several funnels: a bar per funnel (its open deals). */
  | { kind: "funnels"; funnels: { id: string; name: string; count: number; value: number }[] }
  /** The company has no funnel. */
  | { kind: "none" };

/**
 * The dashboard's funnel bars for the resolved funnel. In "Geral" with a single funnel, that funnel's stages (a bar
 * per funnel would be one bar).
 */
export async function getFunnelChart(organizationId: string, funnel: DashboardFunnel): Promise<FunnelChart> {
  const db = tenantDb(organizationId);
  const single = funnel.pipelineId ?? (funnel.pipelines.length === 1 ? funnel.pipelines[0].id : null);
  if (single) return { kind: "stages", pipelineId: single, stages: await stageInsights(db, single) };
  if (funnel.pipelines.length === 0) return { kind: "none" };
  const grouped = await db.opportunity.groupBy({
    by: ["pipelineId"],
    where: { status: "OPEN" },
    _count: { _all: true },
    _sum: { value: true },
  });
  const byFunnel = new Map(
    grouped.map((g) => [g.pipelineId, { count: g._count._all, value: Number(g._sum.value ?? 0) }]),
  );
  return {
    kind: "funnels",
    funnels: funnel.pipelines.map((p) => ({ id: p.id, name: p.name, ...(byFunnel.get(p.id) ?? { count: 0, value: 0 }) })),
  };
}

/**
 * The dashboard's KPI cards for the resolved funnel (null = "Geral"): the open deals now, and the won and lost deals
 * closed in the period. All reads scoped to the org.
 */
export async function getDashboardInsights(
  organizationId: string,
  opts: { pipelineId: string | null; period: SalesPeriod },
): Promise<DashboardInsights> {
  const db = tenantDb(organizationId);
  const { pipelineId, period } = opts;

  const stageRows = await stageInsights(db, pipelineId);
  const openCount = stageRows.reduce((a, s) => a + s.count, 0);
  const openValue = stageRows.reduce((a, s) => a + s.value, 0);
  const weightedValue = stageRows.reduce((a, s) => a + s.value * (s.probability / 100), 0);
  const withOpen = stageRows.filter((s) => s.count > 0);
  const forecastUnset = withOpen.length > 0 && withOpen.every((s) => s.probability === 0);

  const start = rangeStart(period);
  const closed = { ...(start ? closedIn({ gte: start }) : {}), ...(pipelineId ? { pipelineId } : {}) };

  const [wonAgg, lostCount, companies, contacts, sentMonth] = await Promise.all([
    db.opportunity.aggregate({
      where: { status: "WON", ...closed },
      _count: { _all: true },
      _sum: { value: true },
    }),
    db.opportunity.count({ where: { status: "LOST", ...closed } }),
    db.company.count(),
    db.contact.count(),
    db.campaignRecipient.count({
      where: { status: { in: ["SENT", "DELIVERED", "READ"] }, sentAt: { gte: startOfMonth() } },
    }),
  ]);

  return {
    pipeline: {
      openCount,
      openValue,
      weightedValue,
      forecastUnset,
      wonCount: wonAgg._count._all,
      wonValue: Number(wonAgg._sum.value ?? 0),
      lostCount,
    },
    crm: { companies, contacts },
    campaigns: { sentMonth },
  };
}
