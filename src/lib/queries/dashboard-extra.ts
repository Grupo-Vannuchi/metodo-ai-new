import "server-only";
import { tenantDb } from "@/lib/tenant-db";
import { listTeamMembers } from "@/lib/queries/team-chat";
import { instantFilter, type PeriodRange } from "@/lib/dashboard-range";
import { closedDate, closedIn, closedInPeriod } from "@/lib/crm/closed-in";
import { betterCityLabel, companyCity } from "@/lib/crm/company-city";
import { rankWonByRegion, type WonByRegion } from "@/lib/crm/won-by-region";
import { brasiliaMonth, monthStartInstant, shiftMonth } from "@/lib/obras/dates";

/**
 * The dashboard's funnel filter: a funnel already resolved in this company (resolveDashboardFunnel), or null for
 * "Geral" (every funnel). Never a raw id from the URL or a cookie.
 */
const inFunnel = (pipelineId: string | null) => (pipelineId ? { pipelineId } : {});

export type LeaderRow = {
  userId: string;
  name: string;
  wonValue: number;
  wonCount: number;
};

/** Won value per owner in the period (closed in it) — the sales leaderboard. Members with no
 * won deals in the window are dropped; sorted by value desc. */
export async function getSalesLeaderboard(
  organizationId: string,
  range: PeriodRange,
  pipelineId: string | null = null,
): Promise<LeaderRow[]> {
  const db = tenantDb(organizationId);
  const [members, won] = await Promise.all([
    listTeamMembers(organizationId),
    db.opportunity.groupBy({
      by: ["ownerId"],
      where: {
        status: "WON",
        ownerId: { not: null },
        ...closedInPeriod(range),
        ...inFunnel(pipelineId),
      },
      _sum: { value: true },
      _count: { _all: true },
    }),
  ]);
  const byUser = new Map(
    won.map((w) => [w.ownerId as string, { value: Number(w._sum.value ?? 0), count: w._count._all }]),
  );
  return members
    .map((m) => ({
      userId: m.userId,
      name: m.name,
      wonValue: byUser.get(m.userId)?.value ?? 0,
      wonCount: byUser.get(m.userId)?.count ?? 0,
    }))
    .filter((r) => r.wonValue > 0 || r.wonCount > 0)
    .sort((a, b) => b.wonValue - a.wonValue);
}

export type TrendPoint = { month: string; wonValue: number; wonCount: number };

/** Won value per month (the Brasília month each deal closed) for the last `months` months (oldest first). Buckets in
 * JS so empty months still appear (a flat bar). */
export async function getMonthlyTrend(
  organizationId: string,
  months = 6,
  pipelineId: string | null = null,
  now: Date = new Date(),
): Promise<TrendPoint[]> {
  const db = tenantDb(organizationId);
  const first = shiftMonth(brasiliaMonth(now), -(months - 1));
  const start = monthStartInstant(first);
  const opps = await db.opportunity.findMany({
    where: { status: "WON", ...closedIn({ gte: start }), ...inFunnel(pipelineId) },
    select: { value: true, closedAt: true, updatedAt: true },
  });

  const buckets: TrendPoint[] = [];
  for (let i = 0; i < months; i++) {
    buckets.push({ month: shiftMonth(first, i), wonValue: 0, wonCount: 0 });
  }
  const idx = new Map(buckets.map((b, i) => [b.month, i]));
  for (const o of opps) {
    const i = idx.get(brasiliaMonth(new Date(closedDate(o))));
    if (i != null) {
      buckets[i].wonValue += Number(o.value);
      buckets[i].wonCount += 1;
    }
  }
  return buckets;
}

/** A cap on the rows read for a ranking: enough for any real period, bounded for "all time". */
const RANKING_SCAN = 20_000;

export type TopProductRow = {
  key: string;
  name: string;
  /** Summed quantity over the proposal lines. */
  quantity: number;
  /** Summed line totals: the value quoted. */
  value: number;
  /** In how many proposals it appears. */
  proposals: number;
};

/**
 * Products and services most quoted in the proposals created in the period: summed quantity and value of
 * their proposal lines, and in how many proposals they appear. A catalog item groups by product (shown
 * with its catalog name); a free-text line groups by its name. Top `limit` by value.
 */
export async function getTopProducts(
  organizationId: string,
  range: PeriodRange,
  pipelineId: string | null = null,
  limit = 8,
): Promise<TopProductRow[]> {
  const db = tenantDb(organizationId);
  const created = instantFilter(range);
  // With a funnel, only proposals of that funnel's opportunities (a proposal without one is "Geral" only). The budget's
  // proposals (plan 7d) never count: thousands of lines would take the ranking and the reading window.
  const proposal = {
    budgetVersionId: null,
    ...(created ? { createdAt: created } : {}),
    ...(pipelineId ? { opportunity: { is: { pipelineId } } } : {}),
  };
  const items = await db.proposalItem.findMany({
    where: { proposal },
    select: { proposalId: true, productServiceId: true, name: true, quantity: true, total: true },
    orderBy: { createdAt: "desc" },
    take: RANKING_SCAN,
  });

  const acc = new Map<string, { name: string; productId: string | null; quantity: number; value: number; proposals: Set<string> }>();
  for (const it of items) {
    const name = it.name.trim();
    const key = it.productServiceId ? `p:${it.productServiceId}` : `n:${name.toLowerCase()}`;
    if (!it.productServiceId && !name) continue;
    const row = acc.get(key) ?? { name, productId: it.productServiceId, quantity: 0, value: 0, proposals: new Set<string>() };
    row.quantity += Number(it.quantity);
    row.value += Number(it.total);
    row.proposals.add(it.proposalId);
    acc.set(key, row);
  }

  const productIds = [...acc.values()].map((r) => r.productId).filter((id): id is string => !!id);
  const catalog = productIds.length
    ? await db.productService.findMany({ where: { id: { in: productIds } }, select: { id: true, name: true } })
    : [];
  const catalogName = new Map(catalog.map((p) => [p.id, p.name]));

  return [...acc.entries()]
    .map(([key, r]) => ({
      key,
      name: (r.productId && catalogName.get(r.productId)) || r.name || "—",
      quantity: Math.round(r.quantity * 100) / 100,
      value: Math.round(r.value * 100) / 100,
      proposals: r.proposals.size,
    }))
    .sort((a, b) => b.value - a.value || b.quantity - a.quantity)
    .slice(0, limit);
}

export type TopLocationRow = {
  key: string;
  /** "City/UF", or null for opportunities whose company has no city. */
  label: string | null;
  count: number;
  value: number;
};

/**
 * Where the funnel's opportunities are: the opportunities created in the period, grouped by the city/UF of
 * their client company (Company.address). Those without a company or a city fall into one "no city" row.
 * Top `limit` by count, then value.
 */
export async function getTopLocations(
  organizationId: string,
  range: PeriodRange,
  pipelineId: string | null = null,
  limit = 8,
): Promise<TopLocationRow[]> {
  const db = tenantDb(organizationId);
  const created = instantFilter(range);
  const opps = await db.opportunity.findMany({
    where: { ...(created ? { createdAt: created } : {}), ...inFunnel(pipelineId) },
    select: { value: true, company: { select: { address: true } } },
    orderBy: { createdAt: "desc" },
    take: RANKING_SCAN,
  });

  const acc = new Map<string, TopLocationRow>();
  for (const o of opps) {
    const c = companyCity(o.company?.address);
    const key = c?.key ?? "";
    const label = c?.label ?? null;
    const row = acc.get(key) ?? { key: key || "none", label, count: 0, value: 0 };
    // The same city typed in different cases is one row; show a spelling that starts with a capital.
    if (label && row.label) row.label = betterCityLabel(row.label, label);
    row.count += 1;
    row.value += Number(o.value);
    acc.set(key, row);
  }

  return [...acc.values()]
    .map((r) => ({ ...r, value: Math.round(r.value * 100) / 100 }))
    .sort((a, b) => b.count - a.count || b.value - a.value)
    .slice(0, limit);
}

/**
 * Services won by region (spec §4): the deals won in the period (closedInPeriod, the won card's rule) and in the
 * funnel, grouped by the client's city and, inside it, by the deal's catalog item (rankWonByRegion). Reads the most
 * recent RANKING_SCAN deals, in the closed list's order.
 */
export async function getWonByRegion(
  organizationId: string,
  range: PeriodRange,
  pipelineId: string | null = null,
): Promise<WonByRegion> {
  const db = tenantDb(organizationId);
  const opps = await db.opportunity.findMany({
    where: { status: "WON", ...closedInPeriod(range), ...inFunnel(pipelineId) },
    select: {
      value: true,
      productServiceId: true,
      productService: { select: { name: true } },
      company: { select: { address: true } },
    },
    orderBy: [{ closedAt: { sort: "desc", nulls: "last" } }, { updatedAt: "desc" }, { id: "desc" }],
    take: RANKING_SCAN,
  });
  return rankWonByRegion(
    opps.map((o) => ({
      value: Number(o.value),
      address: o.company?.address,
      serviceId: o.productServiceId,
      serviceName: o.productService?.name ?? null,
    })),
  );
}
