/**
 * Database check of the dashboard by funnel (app/page.tsx): what only the real Postgres proves.
 *
 * The dashboard has one filter bar (funnel and period). The funnel comes from ?funnel= or the dashboard_funnel cookie,
 * is resolved among the company's funnels (resolveDashboardFunnel; anything else is "Geral") and filters the cards, the
 * funnel bars, the pie, the report, the rankings and the trend; the goals add up every funnel. A deal counts in the
 * period it closed (closedIn: closedAt, and updatedAt only for deals closed before closedAt existed), so a deal won last
 * month and edited today is not a sale of this month.
 *
 * Covers: (1) the cards per funnel and in "Geral" (the sum), with the forecast by each stage's %; (2) a deal won last
 * month and edited today is out of the period's won, the ranking and this month of the trend, and a deal with no
 * closedAt counts by updatedAt; (3) the pie in "Geral" keeps "Funil · Novo" of two funnels apart and, with a funnel,
 * shows only its stages, each with the color of its place; (3b) 9 slices give the 7 largest plus "Outros" with the sum;
 * (4) the funnel resolves only among the company's funnels (another company's id, "all", garbage: "Geral"); (5) the
 * report, the products and the cities follow the funnel, and the report never filters by an id it did not find;
 * (6) the goals count by closedIn, every funnel; (7) every stage with open deals at 0% sets forecastUnset; (8) the month
 * is Brasília's: a sale at 23:30 on the last day (already the next month in UTC) counts in its month in the trend, the
 * goals and the period. Runs with TZ=UTC, like the production server, so a `new Date(y, m, 1)` in place of the
 * Brasília month shows up here too.
 *
 * Creates two companies (`DASHBOARD-FUNNEL-A/B-<stamp>`) and two users (`dashboard-funnel-<stamp>-*@example.test`) and
 * ALWAYS deletes them with all they hold, even when a check fails. A run that is killed leaves them behind: delete by
 * hand the organizations whose `slug` starts with `dashboard-funnel-` (their data first) and those users.
 *
 * Run: npm run check:dashboard-funnel:db   (local only: needs the local Postgres up and a valid .env; not in CI)
 * Exits non-zero on the first failure.
 */
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { assertLocalDatabase, assertLocalRedis } from "./lib/local-db";
import { getDashboardInsights, getFunnelChart, resolveDashboardFunnel } from "@/lib/queries/insights";
import { dashboardPie, finalizePie, PIE_OTHER } from "@/lib/queries/dashboard";
import { getSalesReport } from "@/lib/queries/sales-report";
import {
  getMonthlyTrend,
  getSalesLeaderboard,
  getTopLocations,
  getTopProducts,
  getWonByRegion,
} from "@/lib/queries/dashboard-extra";
import { listClosedOpportunities } from "@/lib/queries/crm";
import { CLOSED_PAGE_SIZE } from "@/lib/crm/closed-list";
import { currentMonth, getGoals } from "@/lib/queries/goals";
import { presetRange, resolveDashboardPeriod } from "@/lib/dashboard-range";
import { brasiliaDayInterval, brasiliaMonth, shiftMonth } from "@/lib/obras/dates";

// The server runs in UTC (Node reads TZ again when it changes).
process.env.TZ = "UTC";

const connectionString = process.env.DATABASE_URL;
assertLocalDatabase("check:dashboard-funnel:db", connectionString);
assertLocalRedis("check:dashboard-funnel:db");
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

const stamp = Date.now().toString(36);
const now = new Date();
// Months as the dashboard counts them: in Brasília. Noon of the 15th of last month, well inside it.
const lastMonth = new Date(`${shiftMonth(brasiliaMonth(now), -1)}-15T15:00:00Z`);
const monthKey = (d: Date) => brasiliaMonth(d);

const s = {
  orgA: "",
  orgB: "",
  userA: "",
  userB: "",
  vendas: "",
  obras: "",
  grande: "",
  stage: {} as Record<string, string>,
};

const near = (actual: number, expected: number, what: string) =>
  assert.ok(Math.abs(actual - expected) < 0.005, `${what}: ${actual} ≠ ${expected}`);

async function funnel(org: string, name: string, order: number, isDefault = false): Promise<string> {
  return (await prisma.pipeline.create({ data: { organizationId: org, name, order, isDefault } })).id;
}

async function stage(org: string, pipelineId: string, name: string, order: number, probability: number) {
  return (await prisma.stage.create({ data: { organizationId: org, pipelineId, name, order, probability } })).id;
}

async function opp(
  org: string,
  pipelineId: string,
  stageId: string,
  title: string,
  value: number,
  extra: { status?: "OPEN" | "WON" | "LOST"; closedAt?: Date | null; ownerId?: string; companyId?: string } = {},
): Promise<string> {
  return (
    await prisma.opportunity.create({
      data: {
        organizationId: org,
        pipelineId,
        stageId,
        title,
        value,
        status: extra.status ?? "OPEN",
        closedAt: extra.closedAt ?? null,
        ownerId: extra.ownerId ?? null,
        companyId: extra.companyId ?? null,
      },
    })
  ).id;
}

const cases: { name: string; fn: () => Promise<void> }[] = [];
const check = (name: string, fn: () => Promise<void>) => cases.push({ name, fn });

check("1. the cards follow the funnel, and \"Geral\" is the sum (forecast by each stage's %)", async () => {
  const vendas = await getDashboardInsights(s.orgA, { pipelineId: s.vendas, range: presetRange("MONTH") });
  assert.equal(vendas.pipeline.openCount, 2);
  near(vendas.pipeline.openValue, 3000, "valor em aberto (Vendas)");
  near(vendas.pipeline.weightedValue, 1000 * 0.1 + 2000 * 0.5, "previsão (Vendas)");
  const obras = await getDashboardInsights(s.orgA, { pipelineId: s.obras, range: presetRange("MONTH") });
  assert.equal(obras.pipeline.openCount, 2);
  near(obras.pipeline.openValue, 1000, "valor em aberto (Obras)");
  near(obras.pipeline.weightedValue, 400 * 0.2 + 600 * 0.8, "previsão (Obras)");
  const geral = await getDashboardInsights(s.orgA, { pipelineId: null, range: presetRange("MONTH") });
  assert.equal(geral.pipeline.openCount, 4);
  near(geral.pipeline.openValue, 4000, "valor em aberto (Geral)");
  near(geral.pipeline.weightedValue, 1100 + 560, "previsão (Geral)");
  // The funnel bars: Vendas' stages; in "Geral", one bar per funnel.
  const funnelVendas = await getFunnelChart(s.orgA, await resolveDashboardFunnel(s.orgA, s.vendas));
  assert.equal(funnelVendas.kind, "stages");
  assert.deepEqual(
    funnelVendas.kind === "stages" ? funnelVendas.stages.map((x) => `${x.name}:${x.count}`) : [],
    ["Novo:1", "Proposta:1"],
  );
  const funnelGeral = await getFunnelChart(s.orgA, await resolveDashboardFunnel(s.orgA, "all"));
  assert.equal(funnelGeral.kind, "funnels");
  assert.deepEqual(
    funnelGeral.kind === "funnels" ? funnelGeral.funnels.map((f) => `${f.name}:${f.count}:${f.value}`) : [],
    ["Vendas:2:3000", "Obras:2:1000"],
  );
});

check("2. a deal won last month and edited today is not a sale of this month; no closedAt counts by updatedAt", async () => {
  // Vendas: "Antiga" (closedAt last month, updatedAt now), "Legada" (closedAt null, updatedAt now), "Nova" (now).
  const vendas = await getDashboardInsights(s.orgA, { pipelineId: s.vendas, range: presetRange("MONTH") });
  assert.equal(vendas.pipeline.wonCount, 2);
  near(vendas.pipeline.wonValue, 700 + 300, "ganhos no período (Vendas)");
  assert.equal(vendas.pipeline.lostCount, 0);
  const obras = await getDashboardInsights(s.orgA, { pipelineId: s.obras, range: presetRange("MONTH") });
  assert.equal(obras.pipeline.wonCount, 1);
  assert.equal(obras.pipeline.lostCount, 1);
  const geral = await getDashboardInsights(s.orgA, { pipelineId: null, range: presetRange("MONTH") });
  near(geral.pipeline.wonValue, 700 + 300 + 900, "ganhos no período (Geral)");
  // "All time" does count "Antiga".
  near((await getDashboardInsights(s.orgA, { pipelineId: s.vendas, range: presetRange("ALL") })).pipeline.wonValue, 6000, "tudo");

  const ranking = await getSalesLeaderboard(s.orgA, presetRange("MONTH"), null);
  assert.deepEqual(
    ranking.map((r) => `${r.name}:${r.wonValue}`),
    ["Bruno Teste:1200", "Ana Teste:700"],
  );
  const rankingVendas = await getSalesLeaderboard(s.orgA, presetRange("MONTH"), s.vendas);
  assert.deepEqual(
    rankingVendas.map((r) => `${r.name}:${r.wonValue}`),
    ["Ana Teste:700", "Bruno Teste:300"],
  );

  const trend = await getMonthlyTrend(s.orgA, 6, s.vendas);
  const byMonth = new Map(trend.map((p) => [p.month, p.wonValue]));
  near(byMonth.get(monthKey(now)) ?? -1, 1000, "tendência, este mês (Vendas)");
  near(byMonth.get(monthKey(lastMonth)) ?? -1, 5000, "tendência, mês passado (Vendas)");
  const trendObras = await getMonthlyTrend(s.orgA, 6, s.obras);
  near(trendObras.find((p) => p.month === monthKey(now))?.wonValue ?? -1, 900, "tendência, este mês (Obras)");
});

check("3. the pie keeps \"Funil · Novo\" of two funnels apart in \"Geral\"; with a funnel, only its stages", async () => {
  const geral = await dashboardPie(s.orgA, "opps_by_stage", await resolveDashboardFunnel(s.orgA, "all"));
  assert.deepEqual(
    geral.map((x) => `${x.key}:${x.value}:${x.slot}`).sort(),
    ["Obras · Fechamento:1:3", "Obras · Novo:1:2", "Vendas · Novo:1:0", "Vendas · Proposta:1:1"],
  );
  const vendas = await dashboardPie(s.orgA, "value_by_stage", await resolveDashboardFunnel(s.orgA, s.vendas));
  assert.deepEqual(
    vendas.map((x) => `${x.key}:${x.value}:${x.slot}`),
    ["Proposta:2000:1", "Novo:1000:0"],
  );
  // The status pie follows the funnel too (Obras: 2 open, 1 won, 1 lost).
  const status = await dashboardPie(s.orgA, "opps_by_status", await resolveDashboardFunnel(s.orgA, s.obras));
  assert.deepEqual(
    status.map((x) => `${x.key}:${x.value}`).sort(),
    ["LOST:1", "OPEN:2", "WON:1"],
  );
});

check("3b. more than 7 slices: the 7 largest and \"Outros\" with the sum of the rest", async () => {
  const pie = await dashboardPie(s.orgB, "value_by_stage", await resolveDashboardFunnel(s.orgB, s.grande));
  assert.equal(pie.length, 8);
  assert.deepEqual(
    pie.slice(0, 7).map((x) => `${x.key}:${x.value}`),
    ["E9:900", "E8:800", "E7:700", "E6:600", "E5:500", "E4:400", "E3:300"],
  );
  assert.deepEqual(pie[7], { key: PIE_OTHER, value: 300, slot: null });
  // Not all in the first 7 places: colors 0..6 by the stage order among those shown (E3 first, E9 last).
  assert.equal(pie.find((x) => x.key === "E3")?.slot, 0);
  assert.equal(pie.find((x) => x.key === "E9")?.slot, 6);
  // The fold in finalizePie, without the database: same-key slices merge, empties drop.
  const folded = finalizePie([
    ...Array.from({ length: 9 }, (_, i) => ({ key: `k${i}`, value: i + 1, order: i })),
    { key: "k8", value: 1, order: 8 },
    { key: "zero", value: 0, order: 9 },
  ]);
  assert.deepEqual(
    folded.map((x) => `${x.key}:${x.value}`),
    ["k8:10", "k7:8", "k6:7", "k5:6", "k4:5", "k3:4", "k2:3", `${PIE_OTHER}:3`],
  );
});

check("4. the funnel resolves only among the company's funnels", async () => {
  assert.equal((await resolveDashboardFunnel(s.orgA, s.vendas)).pipelineId, s.vendas);
  assert.equal((await resolveDashboardFunnel(s.orgA, s.grande)).pipelineId, null, "funil de outra empresa");
  assert.equal((await resolveDashboardFunnel(s.orgA, "all")).pipelineId, null);
  assert.equal((await resolveDashboardFunnel(s.orgA, "nao-existe")).pipelineId, null);
  assert.equal((await resolveDashboardFunnel(s.orgA, undefined)).pipelineId, null);
  const a = await resolveDashboardFunnel(s.orgA, null);
  assert.deepEqual(
    a.pipelines.map((p) => p.name),
    ["Vendas", "Obras"],
  );
  // The pie route resolves the same way: another company's id is "Geral", never a filter of its own.
  const pie = await dashboardPie(s.orgA, "opps_by_stage", await resolveDashboardFunnel(s.orgA, s.grande));
  assert.equal(pie.length, 4);
});

check("5. the report, the products and the cities follow the funnel", async () => {
  const vendas = await getSalesReport(s.orgA, presetRange("MONTH"), s.vendas);
  assert.equal(vendas.won, 2);
  assert.equal(vendas.lost, 0);
  assert.deepEqual(
    vendas.funnel.map((x) => x.name),
    ["Novo", "Proposta"],
  );
  const obras = await getSalesReport(s.orgA, presetRange("MONTH"), s.obras);
  assert.equal(obras.won, 1);
  assert.equal(obras.lost, 1);
  assert.deepEqual(
    obras.funnel.map((x) => x.name),
    ["Novo", "Fechamento"],
  );
  // An id the company does not have is "Geral" (every funnel; the snapshot is the default one), never a filter.
  const foreign = await getSalesReport(s.orgA, presetRange("MONTH"), s.grande);
  assert.equal(foreign.won, 3);
  assert.deepEqual(
    foreign.funnel.map((x) => x.name),
    ["Novo", "Proposta"],
  );

  const names = async (pipelineId: string | null) =>
    (await getTopProducts(s.orgA, presetRange("MONTH"), pipelineId)).map((p) => p.name).sort();
  assert.deepEqual(await names(s.vendas), ["Telha"]);
  assert.deepEqual(await names(s.obras), ["Cimento"]);
  assert.deepEqual(await names(null), ["Areia", "Cimento", "Telha"]);

  const cities = async (pipelineId: string | null) =>
    (await getTopLocations(s.orgA, presetRange("MONTH"), pipelineId)).map((l) => `${l.label}:${l.count}`).sort();
  assert.deepEqual(await cities(s.vendas), ["Campinas/SP:5"]);
  assert.deepEqual(await cities(s.obras), ["Santos/SP:4"]);
});

check("6. the goals count by closedIn, every funnel", async () => {
  const goals = await getGoals(s.orgA, currentMonth());
  const byName = new Map(goals.map((g) => [g.name, g]));
  near(byName.get("Ana Teste")?.achieved ?? -1, 700, "meta da Ana (sem a venda do mês passado)");
  near(byName.get("Ana Teste")?.target ?? -1, 2000, "alvo da Ana");
  near(byName.get("Bruno Teste")?.achieved ?? -1, 1200, "meta do Bruno (dois funis)");
});

check("7. every stage with open deals at 0% sets forecastUnset (and a set-up funnel does not)", async () => {
  const b = await getDashboardInsights(s.orgB, { pipelineId: null, range: presetRange("MONTH") });
  assert.equal(b.pipeline.forecastUnset, true);
  near(b.pipeline.weightedValue, 0, "previsão sem %");
  assert.equal((await getDashboardInsights(s.orgA, { pipelineId: s.vendas, range: presetRange("MONTH") })).pipeline.forecastUnset, false);
  assert.equal((await getDashboardInsights(s.orgA, { pipelineId: null, range: presetRange("MONTH") })).pipeline.forecastUnset, false);
});

check("8. the month is Brasília's: a sale at 23:30 on 31/03 in Brasília (02:30Z on 01/04) counts in March", async () => {
  const at = new Date("2025-04-01T02:30:00Z");
  const fechamento = await prisma.stage.findFirstOrThrow({
    where: { organizationId: s.orgA, pipelineId: s.obras, name: "Fechamento" },
    select: { id: true },
  });
  const id = await opp(s.orgA, s.obras, fechamento.id, "Virada do mês", 777, { status: "WON", closedAt: at, ownerId: s.userA });
  try {
    const trend = await getMonthlyTrend(s.orgA, 6, s.obras, new Date("2025-04-15T12:00:00Z"));
    assert.deepEqual(
      trend.map((p) => p.month),
      ["2024-11", "2024-12", "2025-01", "2025-02", "2025-03", "2025-04"],
    );
    near(trend.find((p) => p.month === "2025-03")?.wonValue ?? -1, 777, "tendência, março");
    near(trend.find((p) => p.month === "2025-04")?.wonValue ?? -1, 0, "tendência, abril");
    const achieved = async (month: string) =>
      (await getGoals(s.orgA, month)).find((g) => g.name === "Ana Teste")?.achieved ?? -1;
    near(await achieved("2025-03"), 777, "meta de março");
    near(await achieved("2025-04"), 0, "meta de abril");
    assert.equal(currentMonth(at), "2025-03");
    assert.equal(presetRange("MONTH", at).gte?.toISOString(), "2025-03-01T03:00:00.000Z");
    assert.equal(presetRange("YEAR", new Date("2025-01-01T02:59:00Z")).gte?.toISOString(), "2024-01-01T03:00:00.000Z");
  } finally {
    await prisma.opportunity.deleteMany({ where: { id } });
  }
});

check("9. a custom period counts the whole \"to\" day in Brasília: 23:30 in, 00:00 of the next day out", async () => {
  const range = brasiliaDayInterval("2025-05-01", "2025-05-10");
  assert.ok(range);
  assert.deepEqual(resolveDashboardPeriod({ from: "2025-05-01", to: "2025-05-10" }, "MONTH").range, range);
  const inside = new Date("2025-05-11T02:30:00Z"); // 23:30 of 10/05 in Brasília
  const outside = new Date("2025-05-11T03:00:00Z"); // 00:00 of 11/05 in Brasília
  const before = new Date("2025-05-01T02:59:59Z"); // 23:59:59 of 30/04 in Brasília
  const fechamento = await prisma.stage.findFirstOrThrow({
    where: { organizationId: s.orgA, pipelineId: s.obras, name: "Fechamento" },
    select: { id: true },
  });
  const santos = await prisma.company.findFirstOrThrow({
    where: { organizationId: s.orgA, name: "Cliente Santos" },
    select: { id: true },
  });
  const ids: string[] = [];
  try {
    for (const [label, at, value] of [
      ["Dentro", inside, 111],
      ["Fora", outside, 222],
      ["Antes", before, 444],
    ] as const) {
      const id = await opp(s.orgA, s.obras, fechamento.id, `Período ${label}`, value, {
        status: "WON",
        closedAt: at,
        ownerId: s.userA,
        companyId: santos.id,
      });
      ids.push(id);
      // Created at the same instant: the cities and the proposals count by createdAt.
      await prisma.opportunity.updateMany({ where: { id }, data: { createdAt: at } });
      const p = await prisma.proposal.create({
        data: { organizationId: s.orgA, title: `Proposta ${label}`, opportunityId: id, createdAt: at },
      });
      await prisma.proposalItem.create({
        data: { organizationId: s.orgA, proposalId: p.id, name: `Item ${label}`, quantity: 1, unitPrice: value, total: value },
      });
    }

    const ins = await getDashboardInsights(s.orgA, { pipelineId: s.obras, range });
    assert.equal(ins.pipeline.wonCount, 1, "cartão: só a das 23:30");
    near(ins.pipeline.wonValue, 111, "cartão, valor");
    const report = await getSalesReport(s.orgA, range, s.obras);
    assert.equal(report.won, 1, "relatório");
    near(report.wonValue, 111, "relatório, valor");
    const ranking = await getSalesLeaderboard(s.orgA, range, s.obras);
    near(ranking.find((r) => r.name === "Ana Teste")?.wonValue ?? -1, 111, "ranking");
    const products = await getTopProducts(s.orgA, range, s.obras);
    assert.deepEqual(products.map((p) => p.name), ["Item Dentro"], "mais orçados, pelo createdAt da proposta");
    const cities = await getTopLocations(s.orgA, range, s.obras);
    assert.deepEqual(cities.map((c) => `${c.label}:${c.count}`), ["Santos/SP:1"], "cidades, pelo createdAt");
    // "Tudo" has no bounds: the three, plus the seeded "Obra ganha" (900).
    const all = await getDashboardInsights(s.orgA, { pipelineId: s.obras, range: presetRange("ALL") });
    near(all.pipeline.wonValue, 900 + 111 + 222 + 444, "tudo");
  } finally {
    await prisma.proposalItem.deleteMany({ where: { proposal: { opportunityId: { in: ids } } } });
    await prisma.proposal.deleteMany({ where: { opportunityId: { in: ids } } });
    await prisma.opportunity.deleteMany({ where: { id: { in: ids } } });
  }
});

check("10. the closed list counts what the won card counts; a foreign funnel is ignored; never another company's", async () => {
  for (const [pipelineId, range, what] of [
    [s.vendas, presetRange("MONTH"), "Vendas, mês"],
    [s.obras, presetRange("MONTH"), "Obras, mês"],
    [null, presetRange("MONTH"), "Geral, mês"],
    [s.vendas, presetRange("ALL"), "Vendas, tudo"],
    [null, presetRange("ALL"), "Geral, tudo"],
  ] as const) {
    const card = await getDashboardInsights(s.orgA, { pipelineId, range });
    const list = await listClosedOpportunities(s.orgA, { status: "WON", range, pipelineId });
    assert.equal(list.total, card.pipeline.wonCount, `lista = cartão (${what})`);
    assert.ok(list.total <= CLOSED_PAGE_SIZE, `o caso de valor cabe numa página (${what})`);
    near(list.rows.reduce((a, r) => a + r.value, 0), card.pipeline.wonValue, `valor (${what})`);
    assert.equal(list.funnel?.id ?? null, pipelineId, `funil (${what})`);
  }
  assert.equal((await listClosedOpportunities(s.orgA, { status: "WON", pipelineId: s.vendas })).funnel?.name, "Vendas");

  const e1 = await prisma.stage.findFirstOrThrow({ where: { organizationId: s.orgB, pipelineId: s.grande, name: "E1" }, select: { id: true } });
  const foreignWon = await opp(s.orgB, s.grande, e1.id, "Ganha da B", 999, { status: "WON", closedAt: new Date() });
  try {
    // A funnel of company B: ignored, the list counts every funnel of A ("Geral").
    const foreign = await listClosedOpportunities(s.orgA, { status: "WON", pipelineId: s.grande });
    const geral = await listClosedOpportunities(s.orgA, { status: "WON" });
    assert.equal(foreign.funnel, null, "funil de fora ignorado");
    assert.equal(foreign.total, geral.total, "funil de fora conta todos os funis");
    for (const l of [foreign, geral, await listClosedOpportunities(s.orgA, {})]) {
      assert.ok(!l.rows.some((r) => r.id === foreignWon), "a ganha da B nunca aparece na A");
    }
    assert.ok((await listClosedOpportunities(s.orgB, { status: "WON" })).rows.some((r) => r.id === foreignWon), "aparece na B");
  } finally {
    await prisma.opportunity.deleteMany({ where: { id: foreignWon } });
  }
});

check("11. the closed list pages by 50 in a stable order: a batch with the same closedAt and the old ones without it", async () => {
  const lote = await funnel(s.orgA, "Lote", 2);
  const fim = await stage(s.orgA, lote, "Fim", 0, 100);
  const same = new Date("2025-06-10T15:00:00Z");
  const base = { organizationId: s.orgA, pipelineId: lote, stageId: fim, value: 1, status: "WON" as const };
  try {
    await prisma.opportunity.createMany({
      data: [
        // A batch closed at the same instant, edited at the same instant: only the id tells them apart.
        ...Array.from({ length: 70 }, (_, i) => ({ ...base, title: `Lote ${i}`, closedAt: same, updatedAt: same })),
        ...Array.from({ length: 20 }, (_, i) => ({ ...base, title: `Distinta ${i}`, closedAt: new Date(same.getTime() + (i + 1) * 3_600_000) })),
        // Closed before closedAt existed: they count (and sort) by updatedAt, after every deal with a closedAt.
        ...Array.from({ length: 15 }, (_, i) => ({ ...base, title: `Antiga ${i}`, closedAt: null, updatedAt: new Date(same.getTime() + (i % 5) * 86_400_000) })),
      ],
    });
    const all = await prisma.opportunity.findMany({ where: { organizationId: s.orgA, pipelineId: lote }, select: { id: true } });
    assert.equal(all.length, 105);

    const rows: Awaited<ReturnType<typeof listClosedOpportunities>>["rows"] = [];
    for (let page = 1; page <= 3; page++) {
      const r = await listClosedOpportunities(s.orgA, { status: "WON", pipelineId: lote, page });
      assert.equal(r.total, 105);
      assert.equal(r.pageCount, 3);
      assert.equal(r.page, page);
      assert.equal(r.rows.length, page < 3 ? 50 : 5, `página ${page}`);
      rows.push(...r.rows);
    }
    assert.equal(new Set(rows.map((r) => r.id)).size, 105, "nenhuma linha repetida entre as páginas");
    assert.deepEqual(rows.map((r) => r.id).sort(), all.map((a) => a.id).sort(), "nenhuma linha perdida");

    const firstOld = rows.findIndex((r) => r.closedAt === null);
    assert.equal(firstOld, 90, "as antigas, sem closedAt, vêm depois de todas as outras");
    for (let i = 1; i < rows.length; i++) {
      const [a, b] = [rows[i - 1], rows[i]];
      if ((a.closedAt === null) !== (b.closedAt === null)) continue;
      assert.ok(a.closedOn.getTime() >= b.closedOn.getTime(), `ordem pela data em que conta (${i})`);
      if (a.closedOn.getTime() === b.closedOn.getTime() && a.closedAt?.getTime() === b.closedAt?.getTime()) {
        assert.ok(a.id > b.id, `empate desfeito pelo id, decrescente (${i})`);
      }
    }

    // Past the last page: no rows, the total and the last page to link to.
    const beyond = await listClosedOpportunities(s.orgA, { status: "WON", pipelineId: lote, page: 4 });
    assert.deepEqual([beyond.rows.length, beyond.total, beyond.pageCount, beyond.page], [0, 105, 3, 4]);
  } finally {
    await prisma.opportunity.deleteMany({ where: { organizationId: s.orgA, pipelineId: lote } });
    await prisma.stage.deleteMany({ where: { id: fim } });
    await prisma.pipeline.deleteMany({ where: { id: lote } });
  }
});

check("12. won by region: period, funnel, never another company's; an inactive service keeps its name", async () => {
  const regioes = await funnel(s.orgA, "Regiões", 3);
  const fim = await stage(s.orgA, regioes, "Fim", 0, 100);
  const proposta = await prisma.stage.findFirstOrThrow({
    where: { organizationId: s.orgA, pipelineId: s.vendas, name: "Proposta" },
    select: { id: true },
  });
  const e1 = await prisma.stage.findFirstOrThrow({
    where: { organizationId: s.orgB, pipelineId: s.grande, name: "E1" },
    select: { id: true },
  });
  const company = async (org: string, name: string, address?: { city: string; uf: string }) =>
    (await prisma.company.create({ data: { organizationId: org, name, ...(address ? { address } : {}) } })).id;
  const companies = [
    await company(s.orgA, "Região Santos", { city: "Santos", uf: "SP" }),
    await company(s.orgA, "Região Vitória", { city: "Vitória", uf: "ES" }),
    await company(s.orgA, "Região sem endereço"),
    await company(s.orgB, "Região da B", { city: "Cidade da B", uf: "RJ" }),
  ];
  const [santos, vitoria, semEndereco, daB] = companies;
  const reforma = (await prisma.productService.create({ data: { organizationId: s.orgA, name: "Reforma" } })).id;
  const telhado = (
    await prisma.productService.create({ data: { organizationId: s.orgA, name: "Telhado antigo", active: false } })
  ).id;
  type Place = { organizationId: string; pipelineId: string; stageId: string };
  const inRegioes: Place = { organizationId: s.orgA, pipelineId: regioes, stageId: fim };
  const inVendas: Place = { organizationId: s.orgA, pipelineId: s.vendas, stageId: proposta.id };
  const inB: Place = { organizationId: s.orgB, pipelineId: s.grande, stageId: e1.id };
  const deal = (
    title: string,
    value: number,
    extra: {
      status?: "WON" | "LOST" | "OPEN";
      closedAt?: Date | null;
      updatedAt?: Date;
      companyId?: string;
      productServiceId?: string;
    },
    place: Place = inRegioes,
  ) => ({
    ...place,
    title: `Região ${title}`,
    value,
    status: extra.status ?? "WON",
    // Won now unless told otherwise (the month is Brasília's; "now" is inside it, like the seed's).
    closedAt: extra.closedAt === undefined ? now : extra.closedAt,
    ...(extra.updatedAt ? { updatedAt: extra.updatedAt } : {}),
    companyId: extra.companyId ?? null,
    productServiceId: extra.productServiceId ?? null,
  });
  try {
    await prisma.opportunity.createMany({
      data: [
        deal("Santos reforma 1", 50_000, { companyId: santos, productServiceId: reforma }),
        deal("Santos reforma 2", 30_000, { companyId: santos, productServiceId: reforma }),
        deal("Santos telhado", 8_000, { companyId: santos, productServiceId: telhado }),
        deal("Vitória", 4_000, { companyId: vitoria }),
        // Closed before closedAt existed: counts by updatedAt (now).
        deal("Vitória antiga", 600, { companyId: vitoria, closedAt: null, updatedAt: now }),
        deal("Sem endereço", 3_000, { companyId: semEndereco }),
        deal("Sem empresa", 1_000, {}),
        // Out: won last month, lost, open.
        deal("Santos mês passado", 999_999, { companyId: santos, closedAt: lastMonth }),
        deal("Santos perdida", 777_777, { companyId: santos, status: "LOST" }),
        deal("Santos aberta", 555_555, { companyId: santos, status: "OPEN", closedAt: null }),
        // Another funnel: out with a funnel, in "Geral".
        deal("Vitória em Vendas", 20_000, { companyId: vitoria, productServiceId: reforma }, inVendas),
        // Company B: never in A.
        deal("da B", 123, { companyId: daB }, inB),
        // The custom period's edge (01/05 → 10/05/2025): 23:30 of 10/05 in Brasília is in, 00:00 of 11/05 is out.
        deal("Borda dentro", 111, { companyId: santos, closedAt: new Date("2025-05-11T02:30:00Z") }),
        deal("Borda fora", 222, { companyId: santos, closedAt: new Date("2025-05-11T03:00:00Z") }),
      ],
    });

    const flat = (r: Awaited<ReturnType<typeof getWonByRegion>>) => ({
      regions: r.regions.map((x) => [
        x.label,
        x.value,
        x.count,
        x.services.map((v) => `${v.name}:${v.value}:${v.count}`),
      ]),
      noCity: r.noCity,
    });
    assert.deepEqual(flat(await getWonByRegion(s.orgA, presetRange("MONTH"), regioes)), {
      regions: [
        ["Santos/SP", 88_000, 3, ["Reforma:80000:2", "Telhado antigo:8000:1"]],
        ["Vitória/ES", 4_600, 2, ["null:4600:2"]],
      ],
      noCity: { value: 4_000, count: 2 },
    });

    // "Geral": every funnel of A (the seed's "Obra ganha", 900 in Santos, and Vendas' 20.000 in Vitória), never B's.
    const geral = await getWonByRegion(s.orgA, presetRange("MONTH"), null);
    near(geral.regions.find((x) => x.label === "Santos/SP")?.value ?? -1, 88_900, "Geral, Santos");
    near(geral.regions.find((x) => x.label === "Vitória/ES")?.value ?? -1, 24_600, "Geral, Vitória");
    assert.ok(!geral.regions.some((x) => x.label === "Cidade da B/RJ"), "a cidade da B nunca aparece na A");
    const inCompanyB = await getWonByRegion(s.orgB, presetRange("MONTH"), null);
    assert.deepEqual(inCompanyB.regions.map((x) => x.label), ["Cidade da B/RJ"], "aparece na B");

    const edge = brasiliaDayInterval("2025-05-01", "2025-05-10");
    assert.ok(edge);
    assert.deepEqual(flat(await getWonByRegion(s.orgA, edge, regioes)), {
      regions: [["Santos/SP", 111, 1, ["null:111:1"]]],
      noCity: null,
    });
  } finally {
    await prisma.opportunity.deleteMany({
      where: { organizationId: { in: [s.orgA, s.orgB] }, title: { startsWith: "Região " } },
    });
    await prisma.productService.deleteMany({ where: { id: { in: [reforma, telhado] } } });
    await prisma.company.deleteMany({ where: { id: { in: companies } } });
    await prisma.stage.deleteMany({ where: { id: fim } });
    await prisma.pipeline.deleteMany({ where: { id: regioes } });
  }
});

async function seed() {
  const a = await prisma.organization.create({
    data: { name: `DASHBOARD-FUNNEL-A-${stamp}`, slug: `dashboard-funnel-a-${stamp}` },
  });
  const b = await prisma.organization.create({
    data: { name: `DASHBOARD-FUNNEL-B-${stamp}`, slug: `dashboard-funnel-b-${stamp}` },
  });
  s.orgA = a.id;
  s.orgB = b.id;
  const ua = await prisma.user.create({ data: { email: `dashboard-funnel-${stamp}-a@example.test`, name: "Ana Teste" } });
  const ub = await prisma.user.create({ data: { email: `dashboard-funnel-${stamp}-b@example.test`, name: "Bruno Teste" } });
  s.userA = ua.id;
  s.userB = ub.id;
  await prisma.membership.createMany({
    data: [
      { organizationId: s.orgA, userId: s.userA, role: "OWNER" },
      { organizationId: s.orgA, userId: s.userB, role: "MEMBER" },
    ],
  });
  await prisma.goal.create({ data: { organizationId: s.orgA, userId: s.userA, month: currentMonth(), targetValue: 2000 } });

  // Company A: two funnels with a same-named stage ("Novo").
  s.vendas = await funnel(s.orgA, "Vendas", 0, true);
  s.obras = await funnel(s.orgA, "Obras", 1);
  const vNovo = await stage(s.orgA, s.vendas, "Novo", 0, 10);
  const vProposta = await stage(s.orgA, s.vendas, "Proposta", 1, 50);
  const oNovo = await stage(s.orgA, s.obras, "Novo", 0, 20);
  const oFechamento = await stage(s.orgA, s.obras, "Fechamento", 1, 80);
  const campinas = (
    await prisma.company.create({ data: { organizationId: s.orgA, name: "Cliente Campinas", address: { city: "Campinas", uf: "SP" } } })
  ).id;
  const santos = (
    await prisma.company.create({ data: { organizationId: s.orgA, name: "Cliente Santos", address: { city: "Santos", uf: "SP" } } })
  ).id;

  const v1 = await opp(s.orgA, s.vendas, vNovo, "Aberta V1", 1000, { companyId: campinas });
  await opp(s.orgA, s.vendas, vProposta, "Aberta V2", 2000, { companyId: campinas });
  const o1 = await opp(s.orgA, s.obras, oNovo, "Aberta O1", 400, { companyId: santos });
  await opp(s.orgA, s.obras, oFechamento, "Aberta O2", 600, { companyId: santos });
  // Won last month and edited today (updatedAt = now on create): not a sale of this month.
  await opp(s.orgA, s.vendas, vProposta, "Antiga", 5000, { status: "WON", closedAt: lastMonth, ownerId: s.userA, companyId: campinas });
  // Closed before closedAt existed: counts by updatedAt (now).
  await opp(s.orgA, s.vendas, vProposta, "Legada", 700, { status: "WON", closedAt: null, ownerId: s.userA, companyId: campinas });
  await opp(s.orgA, s.vendas, vProposta, "Nova", 300, { status: "WON", closedAt: now, ownerId: s.userB, companyId: campinas });
  await opp(s.orgA, s.obras, oFechamento, "Obra ganha", 900, { status: "WON", closedAt: now, ownerId: s.userB, companyId: santos });
  await opp(s.orgA, s.obras, oNovo, "Obra perdida", 100, { status: "LOST", closedAt: now, companyId: santos });

  // Proposals: one of a Vendas deal, one of an Obras deal, one with no deal ("Geral" only).
  for (const [opportunityId, item, total] of [
    [v1, "Telha", 1000],
    [o1, "Cimento", 500],
    [null, "Areia", 200],
  ] as const) {
    const p = await prisma.proposal.create({ data: { organizationId: s.orgA, title: `Proposta ${item}`, opportunityId } });
    await prisma.proposalItem.create({
      data: { organizationId: s.orgA, proposalId: p.id, name: item, quantity: 1, unitPrice: total, total },
    });
  }

  // Company B: one funnel with 9 stages, all at 0%, one open deal each (E1 = 100 … E9 = 900).
  s.grande = await funnel(s.orgB, "Grande", 0, true);
  for (let i = 1; i <= 9; i++) {
    const st = await stage(s.orgB, s.grande, `E${i}`, i - 1, 0);
    await opp(s.orgB, s.grande, st, `Aberta E${i}`, i * 100);
  }
}

async function main() {
  try {
    await seed();
    for (const c of cases) {
      await c.fn();
      console.log(`  ✓ ${c.name}`);
    }
    console.log(`\n✅ Dashboard by funnel (database): ${cases.length} checks passed.`);
  } finally {
    const orgs = [s.orgA, s.orgB].filter(Boolean);
    if (orgs.length) {
      const where = { organizationId: { in: orgs } };
      await prisma.proposalItem.deleteMany({ where });
      await prisma.proposal.deleteMany({ where });
      await prisma.opportunity.deleteMany({ where });
      // Case 12 deletes its own products; this catches one left behind when it fails before its try block.
      await prisma.productService.deleteMany({ where });
      await prisma.stage.deleteMany({ where });
      await prisma.pipeline.deleteMany({ where });
      await prisma.company.deleteMany({ where });
      await prisma.goal.deleteMany({ where });
      await prisma.membership.deleteMany({ where });
      await prisma.organization.deleteMany({ where: { id: { in: orgs } } });
    }
    const users = [s.userA, s.userB].filter(Boolean);
    if (users.length) await prisma.user.deleteMany({ where: { id: { in: users } } });
  }
}

main()
  .catch((e) => {
    console.error(`\n❌ ${e instanceof Error ? e.message : e}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
