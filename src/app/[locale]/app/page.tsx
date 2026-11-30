import { getTranslations } from "next-intl/server";
import {
  TrendingUp,
  CircleDollarSign,
  Target,
  Trophy,
  Building2,
  Contact,
  Send,
  ArrowRight,
  Users,
  BarChart3,
} from "lucide-react";
import { requireOrgContext } from "@/lib/tenant";
import { getDashboardInsights, getFunnelChart } from "@/lib/queries/insights";
import { getSalesReport, type SalesPeriod } from "@/lib/queries/sales-report";
import { getSalesLeaderboard, getMonthlyTrend, getTopProducts, getTopLocations } from "@/lib/queries/dashboard-extra";
import { getGoals, currentMonth } from "@/lib/queries/goals";
import { availablePieModels } from "@/lib/dashboard-access";
import { canUseScreen } from "@/lib/access";
import { hasModule } from "@/config/modules";
import { ModulesHome } from "@/components/dashboard/modules-home";
import { PieCard } from "@/components/dashboard/pie-card";
import { DashboardPeriod } from "@/components/dashboard/dashboard-period";
import { DashboardFunnelSelect } from "@/components/dashboard/dashboard-funnel-select";
import { Link } from "@/i18n/navigation";
import { resolveLocale } from "@/i18n/routing";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

function asPeriod(v: string | undefined): SalesPeriod {
  return v === "30D" || v === "YEAR" || v === "ALL" ? v : "MONTH";
}

export default async function DashboardPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ period?: string; funnel?: string }>;
}) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  // The default dashboard is the sales/CRM view. Without the CRM module, or for a
  // member whose access template leaves the CRM out (the pipeline totals, goals
  // and rankings are the CRM's data), show the modular home instead.
  if (!canUseScreen(ctx, "crm")) {
    return <ModulesHome installed={ctx.modules} allowedScreens={ctx.allowedScreens} userName={ctx.user.name} />;
  }
  const t = await getTranslations("app.dashboard");
  const tr = await getTranslations("crm.reports");
  const sp = await searchParams;
  const period = asPeriod(sp.period);

  const [ins, report, leaderboard, goals, trend, funnel, topProducts, topLocations] = await Promise.all([
    getDashboardInsights(ctx.organizationId),
    getSalesReport(ctx.organizationId, period),
    getSalesLeaderboard(ctx.organizationId, period),
    getGoals(ctx.organizationId, currentMonth()),
    getMonthlyTrend(ctx.organizationId, 6),
    getFunnelChart(ctx.organizationId, sp.funnel),
    getTopProducts(ctx.organizationId, period),
    getTopLocations(ctx.organizationId, period),
  ]);
  const brl = new Intl.NumberFormat(locale === "pt" ? "pt-BR" : "en-US", {
    style: "currency",
    currency: "BRL",
    maximumFractionDigits: 0,
  });
  const fmtMonth = (m: string) => {
    const [y, mo] = m.split("-").map(Number);
    return new Intl.DateTimeFormat(locale === "pt" ? "pt-BR" : "en-US", { month: "short" }).format(
      new Date(y, mo - 1, 1),
    );
  };
  const pct = (n: number) => `${Math.round(n * 100)}%`;
  const maxReason = Math.max(1, ...report.lossReasons.map((l) => l.count));
  const maxStageValue = Math.max(1, ...funnel.stages.map((s) => s.value));
  const funnelCount = funnel.stages.reduce((a, s) => a + s.count, 0);
  const funnelValue = funnel.stages.reduce((a, s) => a + s.value, 0);
  const maxProduct = Math.max(1, ...topProducts.map((p) => p.value));
  const maxLocation = Math.max(1, ...topLocations.map((l) => l.count));
  const qtyFmt = new Intl.NumberFormat(locale === "pt" ? "pt-BR" : "en-US", { maximumFractionDigits: 2 });
  const maxLeader = Math.max(1, ...leaderboard.map((r) => r.wonValue));
  const maxTrend = Math.max(1, ...trend.map((p) => p.wonValue));

  const goalsWithTarget = goals.filter((g) => g.target > 0);
  const teamTarget = goalsWithTarget.reduce((a, g) => a + g.target, 0);
  const teamAchieved = goalsWithTarget.reduce((a, g) => a + g.achieved, 0);
  const teamPct = teamTarget > 0 ? Math.min(100, Math.round((teamAchieved / teamTarget) * 100)) : 0;

  // The same list the pie route accepts (module and, for tasks and finance, the screen).
  const pieModels: string[] = availablePieModels(ctx);

  const kpis = [
    { icon: TrendingUp, label: t("openCount"), value: String(ins.pipeline.openCount) },
    { icon: CircleDollarSign, label: t("openValue"), value: brl.format(ins.pipeline.openValue) },
    { icon: Target, label: t("forecast"), value: brl.format(ins.pipeline.weightedValue) },
    {
      icon: Trophy,
      label: t("wonMonth"),
      value: brl.format(ins.pipeline.wonValue),
      hint: t("wonLost", { won: ins.pipeline.wonCount, lost: ins.pipeline.lostCount }),
    },
  ];

  const secondary = [
    { icon: Building2, label: t("companies"), value: ins.crm.companies, href: "/app/companies" },
    { icon: Contact, label: t("contacts"), value: ins.crm.contacts, href: "/app/contacts" },
    ...(hasModule(ctx.modules, "marketing")
      ? [{ icon: Send, label: t("dispatchMonth"), value: ins.campaigns.sentMonth, href: "/app/campaigns" }]
      : []),
  ];

  return (
    <div className="flex flex-col gap-8">
      {/* Photo hero banner — a dark scrim over the office photo, identical in
          light and dark so the image always shows and the text stays white. */}
      <div className="relative overflow-hidden rounded-2xl border border-border p-6 shadow-sm sm:p-8">
        {/* eslint-disable-next-line @next/next/no-img-element -- decorative, self-hosted */}
        <img
          aria-hidden
          alt=""
          src="/backgrounds/office-2.jpg"
          className="pointer-events-none absolute inset-0 size-full scale-110 object-cover blur-[2px]"
        />
        <div aria-hidden className="pointer-events-none absolute inset-0 bg-gradient-to-r from-slate-950/85 via-slate-950/60 to-slate-950/25" />
        <div className="relative">
          <h1 className="text-2xl font-bold tracking-tight text-white">{t("title")}</h1>
          <p className="mt-1 text-white/75">{t("welcome", { name: ctx.user.name })}</p>
        </div>
      </div>

      <section className="stagger-children grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {kpis.map((k) => (
          <div key={k.label} className="hover-lift glass rounded-xl border border-border p-5 shadow-sm">
            <div className="flex items-center gap-2 text-muted-foreground">
              <k.icon className="size-4" />
              <span className="text-sm">{k.label}</span>
            </div>
            <p className="mt-2 text-2xl font-bold">{k.value}</p>
            {k.hint ? <p className="mt-1 text-xs text-muted-foreground">{k.hint}</p> : null}
          </div>
        ))}
      </section>

      {goalsWithTarget.length > 0 ? (
        <section className="glass rounded-xl border border-border p-5 shadow-sm">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <Target className="size-4 text-brand" />
              {t("goalsTitle")}
            </h2>
            <Link href="/app/goals" className="inline-flex items-center gap-1 text-sm font-medium text-brand hover:underline">
              {t("manageGoals")}
              <ArrowRight className="size-4" />
            </Link>
          </div>
          <div className="mb-4">
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground">{t("goalTeam")}</span>
              <span className="font-medium">
                {brl.format(teamAchieved)} / {brl.format(teamTarget)} · {teamPct}%
              </span>
            </div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted">
              <div
                className={cn("h-full rounded-full transition-all", teamPct >= 100 ? "bg-green-500" : "bg-brand")}
                style={{ width: `${teamPct}%` }}
              />
            </div>
          </div>
          <ul className="flex flex-col gap-2">
            {goalsWithTarget.slice(0, 5).map((g) => {
              const p = g.target > 0 ? Math.min(100, Math.round((g.achieved / g.target) * 100)) : 0;
              return (
                <li key={g.userId} className="flex items-center gap-3">
                  <span className="w-28 shrink-0 truncate text-sm">{g.name}</span>
                  <div className="h-4 flex-1 overflow-hidden rounded-md bg-muted">
                    <div
                      className={cn("h-full rounded-md transition-all", p >= 100 ? "bg-green-500/80" : "bg-brand/80")}
                      style={{ width: `${Math.max(4, p)}%` }}
                    />
                  </div>
                  <span className="w-24 shrink-0 text-right text-xs text-muted-foreground">{brl.format(g.achieved)}</span>
                  <span className="w-9 shrink-0 text-right text-xs font-medium">{p}%</span>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <PieCard models={pieModels} defaultModel="opps_by_stage" />

      <section className="glass rounded-xl border border-border p-5 shadow-sm">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold">{t("funnelTitle")}</h2>
            {funnel.pipelineId && funnel.pipelines.length > 1 ? (
              <DashboardFunnelSelect value={funnel.pipelineId} pipelines={funnel.pipelines} />
            ) : null}
          </div>
          <Link
            href={funnel.pipelineId ? `/app/crm?pipeline=${funnel.pipelineId}` : "/app/crm"}
            className="inline-flex items-center gap-1 text-sm font-medium text-brand hover:underline"
          >
            {t("viewPipeline")}
            <ArrowRight className="size-4" />
          </Link>
        </div>
        {funnel.stages.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{t("emptyFunnel")}</p>
        ) : (
          <>
            <ul className="flex flex-col gap-1">
              {funnel.stages.map((s) => (
                <li key={s.id}>
                  {/* Each bar opens the list of that stage's opportunities. */}
                  <Link
                    href={`/app/crm?pipeline=${funnel.pipelineId}&view=list&stage=${s.id}`}
                    title={t("openStageList", { stage: s.name })}
                    className="flex items-center gap-3 rounded-md px-1 py-1 transition-colors hover:bg-muted/60"
                  >
                    <span className="w-32 shrink-0 truncate text-sm">{s.name}</span>
                    <div className="h-6 flex-1 overflow-hidden rounded-md bg-muted">
                      <div
                        className="flex h-full items-center rounded-md bg-brand/80 px-2"
                        style={{ width: `${Math.max(6, (s.value / maxStageValue) * 100)}%` }}
                      >
                        <span className="truncate text-xs font-medium text-brand-foreground">
                          {brl.format(s.value)}
                        </span>
                      </div>
                    </div>
                    <span className="w-10 shrink-0 text-right text-sm text-muted-foreground">{s.count}</span>
                  </Link>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex items-center justify-between border-t border-border px-1 pt-3 text-sm">
              <span className="font-medium">{t("funnelTotal")}</span>
              <span className="text-muted-foreground">
                <span className="font-semibold text-foreground">{brl.format(funnelValue)}</span>
                {" · "}
                {t("funnelTotalCount", { count: funnelCount })}
              </span>
            </div>
          </>
        )}
      </section>

      {/* Sales performance for the selected period. */}
      <section className="glass rounded-xl border border-border p-5 shadow-sm">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">{tr("title")}</h2>
          <DashboardPeriod value={period} />
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="grid grid-cols-3 gap-3">
            {[
              { label: tr("winRate"), value: pct(report.winRate), hint: tr("wonLost", { won: report.won, lost: report.lost }) },
              { label: tr("avgTicket"), value: brl.format(report.avgTicket) },
              { label: tr("avgCycle"), value: report.avgCycleDays === null ? "—" : tr("days", { n: report.avgCycleDays }) },
            ].map((k) => (
              <div key={k.label} className="rounded-lg border border-border bg-card p-3">
                <p className="text-xs text-muted-foreground">{k.label}</p>
                <p className="mt-1 text-lg font-bold">{k.value}</p>
                {k.hint ? <p className="mt-0.5 text-[11px] text-muted-foreground">{k.hint}</p> : null}
              </div>
            ))}
          </div>
          <div>
            <p className="mb-2 text-xs font-medium text-muted-foreground">{tr("lossReasonsTitle")}</p>
            {report.lossReasons.length === 0 ? (
              <p className="py-4 text-center text-xs text-muted-foreground">{tr("noReasons")}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {report.lossReasons.slice(0, 5).map((l) => (
                  <li key={l.reason} className="flex items-center gap-2">
                    <span className="w-28 shrink-0 truncate text-xs" title={l.reason}>{l.reason}</span>
                    <div className="h-4 flex-1 overflow-hidden rounded-md bg-muted">
                      <div className="h-full rounded-md bg-red-500/70" style={{ width: `${Math.max(6, (l.count / maxReason) * 100)}%` }} />
                    </div>
                    <span className="w-6 shrink-0 text-right text-xs text-muted-foreground">{l.count}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {/* Rankings for the same period. */}
        <div className="mt-6 grid gap-6 border-t border-border pt-5 lg:grid-cols-2">
          <div>
            <p className="mb-2 text-xs font-medium text-muted-foreground">{t("topProductsTitle")}</p>
            {topProducts.length === 0 ? (
              <p className="py-4 text-center text-xs text-muted-foreground">{t("topProductsEmpty")}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {topProducts.map((p) => (
                  <li key={p.key} className="flex items-center gap-2">
                    <span className="w-32 shrink-0 truncate text-xs" title={p.name}>{p.name}</span>
                    <div className="h-4 flex-1 overflow-hidden rounded-md bg-muted">
                      <div className="h-full rounded-md bg-brand/70" style={{ width: `${Math.max(6, (p.value / maxProduct) * 100)}%` }} />
                    </div>
                    <span className="w-44 shrink-0 text-right text-xs text-muted-foreground">
                      <span className="font-medium text-foreground">{brl.format(p.value)}</span>
                      {" · "}
                      {t("topProductsDetail", { qty: qtyFmt.format(p.quantity), count: p.proposals })}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <p className="mb-2 text-xs font-medium text-muted-foreground">{t("topLocationsTitle")}</p>
            {topLocations.length === 0 ? (
              <p className="py-4 text-center text-xs text-muted-foreground">{t("topLocationsEmpty")}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {topLocations.map((l) => (
                  <li key={l.key} className="flex items-center gap-2">
                    <span className={cn("w-32 shrink-0 truncate text-xs", !l.label && "italic text-muted-foreground")} title={l.label ?? undefined}>
                      {l.label ?? t("noCity")}
                    </span>
                    <div className="h-4 flex-1 overflow-hidden rounded-md bg-muted">
                      <div className="h-full rounded-md bg-sky-500/70" style={{ width: `${Math.max(6, (l.count / maxLocation) * 100)}%` }} />
                    </div>
                    <span className="w-44 shrink-0 text-right text-xs text-muted-foreground">
                      <span className="font-medium text-foreground">{t("topLocationsCount", { count: l.count })}</span>
                      {" · "}
                      {brl.format(l.value)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </section>

      <section className="grid gap-4 lg:grid-cols-2">
        {/* Sales leaderboard (won value per person, in the period). */}
        <div className="glass rounded-xl border border-border p-5 shadow-sm">
          <h2 className="mb-4 flex items-center gap-2 text-sm font-semibold">
            <Users className="size-4 text-brand" />
            {t("leaderboardTitle")}
          </h2>
          {leaderboard.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{t("noSales")}</p>
          ) : (
            <ul className="flex flex-col gap-2.5">
              {leaderboard.slice(0, 6).map((r, i) => (
                <li key={r.userId} className="flex items-center gap-3">
                  <span className="w-5 shrink-0 text-center text-xs font-semibold text-muted-foreground">{i + 1}</span>
                  <span className="w-28 shrink-0 truncate text-sm">{r.name}</span>
                  <div className="h-4 flex-1 overflow-hidden rounded-md bg-muted">
                    <div className="h-full rounded-md bg-brand/80 transition-all" style={{ width: `${Math.max(4, (r.wonValue / maxLeader) * 100)}%` }} />
                  </div>
                  <span className="w-24 shrink-0 text-right text-xs font-medium">{brl.format(r.wonValue)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Won-value trend, last 6 months. */}
        <div className="glass rounded-xl border border-border p-5 shadow-sm">
          <h2 className="mb-4 flex items-center gap-2 text-sm font-semibold">
            <BarChart3 className="size-4 text-brand" />
            {t("trendTitle")}
          </h2>
          <div className="flex h-44 items-end gap-2">
            {trend.map((p) => (
              <div key={p.month} className="flex flex-1 flex-col items-center gap-1">
                <div
                  className="w-full rounded-t bg-brand/70 transition-all"
                  style={{ height: `${Math.max(3, (p.wonValue / maxTrend) * 128)}px` }}
                  title={`${fmtMonth(p.month)}: ${brl.format(p.wonValue)}`}
                />
                <span className="text-[10px] capitalize text-muted-foreground">{fmtMonth(p.month)}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="stagger-children grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {secondary.map((s) => (
          <Link
            key={s.label}
            href={s.href}
            className={cn(
              "hover-lift glass flex items-center justify-between rounded-xl border border-border p-5 shadow-sm",
              "hover:border-brand/40",
            )}
          >
            <div>
              <p className="text-sm text-muted-foreground">{s.label}</p>
              <p className="mt-1 text-xl font-semibold">{s.value}</p>
            </div>
            <s.icon className="size-5 text-muted-foreground" />
          </Link>
        ))}
      </section>
    </div>
  );
}
