import { cookies } from "next/headers";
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
  type LucideIcon,
} from "lucide-react";
import { requireOrgContext } from "@/lib/tenant";
import { getDashboardInsights, getFunnelChart, resolveDashboardFunnel } from "@/lib/queries/insights";
import { getSalesReport } from "@/lib/queries/sales-report";
import {
  getSalesLeaderboard,
  getMonthlyTrend,
  getTopProducts,
  getTopLocations,
  getWonByRegion,
} from "@/lib/queries/dashboard-extra";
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
import { formatBRL } from "@/lib/money";
import { ALL_FUNNELS, DASHBOARD_FUNNEL_COOKIE } from "@/lib/dashboard-funnel";
import { resolveDashboardPeriod } from "@/lib/dashboard-range";
import { closedListHref } from "@/lib/crm/closed-list";

export const dynamic = "force-dynamic";

// A top KPI card is a size container, so its value sizes by the card's own width (cqi), and a long value can't
// widen its grid track. The value: 24 px when it fits, down to 18 px; past that it wraps (formatBRL's space is
// non-breaking, so without overflow-wrap it would leave the card). Never clipped, never an ellipsis.
const KPI_CARD_CLASS = "@container hover-lift glass rounded-xl border border-border p-5 shadow-sm";
const KPI_VALUE_CLASS =
  "mt-2 text-[length:clamp(1.125rem,9.5cqi,1.5rem)] leading-snug font-bold tabular-nums [overflow-wrap:anywhere]";
// A sales-report mini card: the same recipe in a narrower card (3 per row): 18 px when it fits, down to 14 px; past
// that it wraps. 12cqi is about the largest factor that keeps "R$ 1.234.567,89" (~8 × the font) on one line.
const REPORT_CARD_CLASS = "@container rounded-lg border border-border bg-card p-3";
const REPORT_VALUE_CLASS =
  "mt-1 text-[length:clamp(0.875rem,12cqi,1.125rem)] leading-snug font-bold tabular-nums [overflow-wrap:anywhere]";

export default async function DashboardPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ period?: string; funnel?: string; from?: string; to?: string }>;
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
  // The period: the fixed buttons or the calendar's from/to (which win when present); an invalid URL shows Mês.
  const period = resolveDashboardPeriod(sp, "MONTH");
  const { range } = period;
  // The funnel: the URL's, else the one this browser last picked (cookie). Either is only a request, resolved among
  // this company's funnels; anything else is "Geral" (null = every funnel).
  const funnel = await resolveDashboardFunnel(
    ctx.organizationId,
    sp.funnel ?? (await cookies()).get(DASHBOARD_FUNNEL_COOKIE)?.value,
  );
  const { pipelineId } = funnel;

  const [ins, report, leaderboard, goals, trend, chart, topProducts, topLocations, wonByRegion] = await Promise.all([
    getDashboardInsights(ctx.organizationId, { pipelineId, range }),
    getSalesReport(ctx.organizationId, range, pipelineId),
    getSalesLeaderboard(ctx.organizationId, range, pipelineId),
    // The goals are per person and add up every funnel (a note says so when a funnel is picked).
    getGoals(ctx.organizationId, currentMonth()),
    getMonthlyTrend(ctx.organizationId, 6, pipelineId),
    getFunnelChart(ctx.organizationId, funnel),
    getTopProducts(ctx.organizationId, range, pipelineId),
    getTopLocations(ctx.organizationId, range, pipelineId),
    getWonByRegion(ctx.organizationId, range, pipelineId),
  ]);
  const fmtMonth = (m: string) => {
    const [y, mo] = m.split("-").map(Number);
    return new Intl.DateTimeFormat(locale === "pt" ? "pt-BR" : "en-US", { month: "short" }).format(
      new Date(y, mo - 1, 1),
    );
  };
  const pct = (n: number) => `${Math.round(n * 100)}%`;
  const maxReason = Math.max(1, ...report.lossReasons.map((l) => l.count));
  // The funnel bars: one per stage of the funnel shown, or one per funnel in "Geral".
  const bars =
    chart.kind === "stages"
      ? chart.stages.map((s) => ({
          id: s.id,
          name: s.name,
          count: s.count,
          value: s.value,
          href: `/app/crm?pipeline=${chart.pipelineId}&view=list&stage=${s.id}`,
          title: t("openStageList", { stage: s.name }),
        }))
      : chart.kind === "funnels"
        ? chart.funnels.map((p) => ({
            id: p.id,
            name: p.name,
            count: p.count,
            value: p.value,
            href: `/app/crm?pipeline=${p.id}`,
            title: t("openFunnel", { funnel: p.name }),
          }))
        : [];
  const maxBarValue = Math.max(1, ...bars.map((b) => b.value));
  const funnelCount = bars.reduce((a, b) => a + b.count, 0);
  const funnelValue = bars.reduce((a, b) => a + b.value, 0);
  const maxProduct = Math.max(1, ...topProducts.map((p) => p.value));
  const maxLocation = Math.max(1, ...topLocations.map((l) => l.count));
  const maxRegion = Math.max(1, ...wonByRegion.regions.map((r) => r.value));
  const qtyFmt = new Intl.NumberFormat(locale === "pt" ? "pt-BR" : "en-US", { maximumFractionDigits: 2 });
  const maxLeader = Math.max(1, ...leaderboard.map((r) => r.wonValue));
  const maxTrend = Math.max(1, ...trend.map((p) => p.wonValue));

  const goalsWithTarget = goals.filter((g) => g.target > 0);
  const teamTarget = goalsWithTarget.reduce((a, g) => a + g.target, 0);
  const teamAchieved = goalsWithTarget.reduce((a, g) => a + g.achieved, 0);
  const teamPct = teamTarget > 0 ? Math.min(100, Math.round((teamAchieved / teamTarget) * 100)) : 0;

  // The same list the pie route accepts (module and, for tasks and finance, the screen).
  const pieModels: string[] = availablePieModels(ctx);

  // Every stage holding an open deal at 0%: the forecast is not set up, which is not R$ 0. The link goes to the funnel
  // shown (or the only one), else to the list of funnels. Setting up stages asks the CRM screen, like this view.
  const canConfigure = canUseScreen(ctx, "crm");
  const configFunnel = pipelineId ?? (funnel.pipelines.length === 1 ? funnel.pipelines[0].id : null);
  const forecastNote = ins.pipeline.forecastUnset
    ? {
        text: configFunnel ? t("forecastUnset") : t("forecastUnsetAll"),
        href: canConfigure ? (configFunnel ? `/app/crm/pipelines/${configFunnel}` : "/app/crm/pipelines") : null,
      }
    : null;

  const kpis: {
    icon: LucideIcon;
    label: string;
    value: string;
    hint?: string;
    note?: { text: string; href: string | null } | null;
    href?: string;
  }[] = [
    { icon: TrendingUp, label: t("openCount"), value: String(ins.pipeline.openCount) },
    { icon: CircleDollarSign, label: t("openValue"), value: formatBRL(ins.pipeline.openValue) },
    {
      icon: Target,
      label: t("forecast"),
      value: forecastNote ? "—" : formatBRL(ins.pipeline.weightedValue),
      note: forecastNote,
    },
    {
      icon: Trophy,
      label: t("wonPeriod"),
      value: formatBRL(ins.pipeline.wonValue),
      hint: t("wonLost", { won: ins.pipeline.wonCount, lost: ins.pipeline.lostCount }),
      href: closedListHref({ status: "WON", period, pipelineId }),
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

      {/* One filter bar for the whole view: the funnel (with 2+ funnels) and the period. */}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        {funnel.pipelines.length > 1 ? (
          <div className="flex items-center gap-2">
            <label htmlFor="dashboard-funnel" className="text-sm text-muted-foreground">
              {t("funnelPick")}
            </label>
            <DashboardFunnelSelect id="dashboard-funnel" value={pipelineId ?? ALL_FUNNELS} pipelines={funnel.pipelines} />
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          <span id="dashboard-period" className="text-sm text-muted-foreground">
            {t("periodPick")}
          </span>
          <DashboardPeriod value={period.kind} from={period.from} to={period.to} labelledBy="dashboard-period" />
        </div>
        {/* The goals are monthly and the trend is the last 6 months: they don't follow another period (spec §1). */}
        {period.kind !== "MONTH" ? (
          <p className="w-full text-xs text-muted-foreground">{t("fixedWindowsNote")}</p>
        ) : null}
      </div>

      {/* 2 columns up to xl: 4 columns of a 1024 px screen leave ~120 px for a value of up to 17 characters. */}
      <section className="stagger-children grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {kpis.map((k) => {
          const body = (
            <>
              <div className="flex items-center gap-2 text-muted-foreground">
                <k.icon className="size-4" />
                <span className="text-sm">{k.label}</span>
                {k.href ? <ArrowRight className="ml-auto size-4" aria-hidden /> : null}
              </div>
              <p className={KPI_VALUE_CLASS}>{k.value}</p>
              {k.hint ? <p className="mt-1 text-xs text-muted-foreground">{k.hint}</p> : null}
              {k.note ? (
                <p className="mt-1 text-xs text-muted-foreground">
                  {k.note.text}
                  {k.note.href ? (
                    <>
                      {" · "}
                      <Link href={k.note.href} className="font-medium text-brand hover:underline">
                        {t("configure")}
                      </Link>
                    </>
                  ) : null}
                </p>
              ) : null}
            </>
          );
          const cls = KPI_CARD_CLASS;
          // The won card opens the list of those deals (closed page), same period and funnel (spec §3).
          return k.href ? (
            <Link key={k.label} href={k.href} className={cn(cls, "block hover:border-brand/40")}>
              {body}
            </Link>
          ) : (
            <div key={k.label} className={cls}>
              {body}
            </div>
          );
        })}
      </section>

      {goalsWithTarget.length > 0 ? (
        <section className="glass rounded-xl border border-border p-5 shadow-sm">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <div className="flex flex-col gap-0.5">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <Target className="size-4 text-brand" />
                {t("goalsTitle")}
              </h2>
              {pipelineId ? <p className="text-xs text-muted-foreground">{t("goalsAllFunnels")}</p> : null}
            </div>
            <Link href="/app/goals" className="inline-flex items-center gap-1 text-sm font-medium text-brand hover:underline">
              {t("manageGoals")}
              <ArrowRight className="size-4" />
            </Link>
          </div>
          <div className="mb-4">
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground">{t("goalTeam")}</span>
              <span className="font-medium tabular-nums">
                {formatBRL(teamAchieved)} / {formatBRL(teamTarget)} · {teamPct}%
              </span>
            </div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted">
              <div
                className={cn("h-full rounded-full transition-all", teamPct >= 100 ? "bg-green-500" : "bg-brand")}
                style={{ width: `${teamPct}%` }}
              />
            </div>
          </div>
          {/* @container: each row lays out by this list's width, not the screen's (a half-width card on a large
              screen is as narrow as a phone): one line from 28rem (@md, 448 px), with the bar on its own row below that. */}
          <ul className="@container flex flex-col gap-2">
            {goalsWithTarget.slice(0, 5).map((g) => {
              const p = g.target > 0 ? Math.min(100, Math.round((g.achieved / g.target) * 100)) : 0;
              return (
                <li
                  key={g.userId}
                  className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-1 @md:flex @md:gap-3"
                >
                  <span className="truncate text-sm @md:w-28 @md:shrink-0">{g.name}</span>
                  {/* In a narrow list the bar takes its own row: the fixed columns leave it no width on one line. */}
                  <div className="col-span-3 row-start-2 h-4 overflow-hidden rounded-md bg-muted @md:flex-1">
                    <div
                      className={cn("h-full rounded-md transition-all", p >= 100 ? "bg-green-500/80" : "bg-brand/80")}
                      style={{ width: `${Math.max(4, p)}%` }}
                    />
                  </div>
                  <span className="text-right text-xs tabular-nums text-muted-foreground @md:w-28 @md:shrink-0">
                    {formatBRL(g.achieved)}
                  </span>
                  <span className="w-9 shrink-0 text-right text-xs font-medium tabular-nums">{p}%</span>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <PieCard models={pieModels} defaultModel="opps_by_stage" funnel={pipelineId ?? ALL_FUNNELS} />

      <section className="glass rounded-xl border border-border p-5 shadow-sm">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">{chart.kind === "funnels" ? t("funnelsTitle") : t("funnelTitle")}</h2>
          <Link
            href={chart.kind === "stages" ? `/app/crm?pipeline=${chart.pipelineId}` : "/app/crm"}
            className="inline-flex items-center gap-1 text-sm font-medium text-brand hover:underline"
          >
            {t("viewPipeline")}
            <ArrowRight className="size-4" />
          </Link>
        </div>
        {bars.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{t("emptyFunnel")}</p>
        ) : (
          <>
            <ul className="@container flex flex-col gap-1">
              {bars.map((b) => (
                <li key={b.id}>
                  {/* Each bar opens that stage's opportunities (or that funnel, in "Geral"). The value and the count
                      sit in columns to the right, so a short bar never hides them. */}
                  <Link
                    href={b.href}
                    title={b.title}
                    className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-1 rounded-md px-1 py-1 transition-colors hover:bg-muted/60 @md:flex @md:gap-3"
                  >
                    <span className="truncate text-sm @md:w-32 @md:shrink-0">{b.name}</span>
                    {/* In a narrow list the bar takes its own row: the fixed columns leave it no width on one line. */}
                    <div className="col-span-3 row-start-2 h-4 overflow-hidden rounded-md bg-muted @md:flex-1">
                      <div
                        className="h-full rounded-md bg-brand/80"
                        style={{ width: `${b.value > 0 ? Math.max(2, (b.value / maxBarValue) * 100) : 0}%` }}
                      />
                    </div>
                    <span className="text-right text-sm font-medium tabular-nums @md:w-32 @md:shrink-0">{formatBRL(b.value)}</span>
                    <span className="w-10 shrink-0 text-right text-sm tabular-nums text-muted-foreground">{b.count}</span>
                  </Link>
                </li>
              ))}
            </ul>
            <div className="mt-3 flex items-center justify-between border-t border-border px-1 pt-3 text-sm">
              <span className="font-medium">{t("funnelTotal")}</span>
              <span className="text-muted-foreground">
                <span className="font-semibold text-foreground">{formatBRL(funnelValue)}</span>
                {" · "}
                {t("funnelTotalCount", { count: funnelCount })}
              </span>
            </div>
          </>
        )}
      </section>

      {/* Sales performance for the selected period. */}
      <section className="glass rounded-xl border border-border p-5 shadow-sm">
        <h2 className="text-sm font-semibold">{tr("title")}</h2>
        <p className="mb-4 mt-0.5 text-xs text-muted-foreground">{t("wonBase")}</p>
        {/* Side by side only from xl: below it, a half fits 3 mini cards at 14 px but not 7 digits (~1218-1263 px). */}
        <div className="grid gap-4 xl:grid-cols-2">
          <div className="@container">
            {/* 3 per row only when the block has room (26rem): at 768 px they stack. */}
            <div className="grid grid-cols-1 gap-3 @min-[26rem]:grid-cols-3">
              {[
                {
                  label: tr("winRate"),
                  value: pct(report.winRate),
                  hint: tr("wonLost", { won: report.won, lost: report.lost }),
                },
                { label: tr("avgTicket"), value: formatBRL(report.avgTicket) },
                {
                  label: tr("avgCycle"),
                  value: report.avgCycleDays === null ? "—" : tr("days", { n: report.avgCycleDays }),
                },
              ].map((k) => (
                <div key={k.label} className={REPORT_CARD_CLASS}>
                  <p className="text-xs text-muted-foreground">{k.label}</p>
                  <p className={REPORT_VALUE_CLASS}>{k.value}</p>
                  {k.hint ? <p className="mt-0.5 text-[11px] text-muted-foreground">{k.hint}</p> : null}
                </div>
              ))}
            </div>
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
            <p className="-mt-1 mb-2 text-[11px] text-muted-foreground">{t("topProductsBase")}</p>
            {topProducts.length === 0 ? (
              <p className="py-4 text-center text-xs text-muted-foreground">{t("topProductsEmpty")}</p>
            ) : (
              <ul className="@container flex flex-col gap-2">
                {topProducts.map((p) => (
                  <li
                    key={p.key}
                    className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 @md:flex @md:gap-2"
                  >
                    <span className="truncate text-xs @md:w-32 @md:shrink-0" title={p.name}>{p.name}</span>
                    {/* In a narrow list the bar takes its own row, like the funnel bars above. */}
                    <div className="col-span-2 row-start-2 h-4 overflow-hidden rounded-md bg-muted @md:flex-1">
                      <div className="h-full rounded-md bg-brand/70" style={{ width: `${Math.max(6, (p.value / maxProduct) * 100)}%` }} />
                    </div>
                    <span className="text-right text-xs tabular-nums text-muted-foreground @md:w-48 @md:shrink-0">
                      <span className="font-medium text-foreground">{formatBRL(p.value)}</span>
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
            <p className="-mt-1 mb-2 text-[11px] text-muted-foreground">{t("topLocationsBase")}</p>
            {topLocations.length === 0 ? (
              <p className="py-4 text-center text-xs text-muted-foreground">{t("topLocationsEmpty")}</p>
            ) : (
              <ul className="@container flex flex-col gap-2">
                {topLocations.map((l) => (
                  <li
                    key={l.key}
                    className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 @md:flex @md:gap-2"
                  >
                    <span
                      className={cn("truncate text-xs @md:w-32 @md:shrink-0", !l.label && "italic text-muted-foreground")}
                      title={l.label ?? undefined}
                    >
                      {l.label ?? t("noCity")}
                    </span>
                    <div className="col-span-2 row-start-2 h-4 overflow-hidden rounded-md bg-muted @md:flex-1">
                      <div className="h-full rounded-md bg-sky-500/70" style={{ width: `${Math.max(6, (l.count / maxLocation) * 100)}%` }} />
                    </div>
                    <span className="text-right text-xs tabular-nums text-muted-foreground @md:w-48 @md:shrink-0">
                      <span className="font-medium text-foreground">{t("topLocationsCount", { count: l.count })}</span>
                      {" · "}
                      {formatBRL(l.value)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {/* Services won by region: the client's city, its top services by value; "Sem cidade" apart (spec §4). */}
          <div className="lg:col-span-2">
            <p className="mb-2 text-xs font-medium text-muted-foreground">{t("wonByRegionTitle")}</p>
            <p className="-mt-1 mb-2 text-[11px] text-muted-foreground">{t("wonByRegionBase")}</p>
            {wonByRegion.regions.length === 0 && !wonByRegion.noCity ? (
              <p className="py-4 text-center text-xs text-muted-foreground">{t("wonByRegionEmpty")}</p>
            ) : (
              <>
                <ul className="@container flex flex-col gap-3">
                  {wonByRegion.regions.map((r) => (
                    <li key={r.key} className="flex flex-col gap-1">
                      <div
                        className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 @md:flex @md:gap-2"
                      >
                        <span className="truncate text-xs font-medium @md:w-32 @md:shrink-0" title={r.label}>
                          {r.label}
                        </span>
                        <div className="col-span-2 row-start-2 h-4 overflow-hidden rounded-md bg-muted @md:flex-1">
                          <div
                            className="h-full rounded-md bg-emerald-500/70"
                            style={{ width: `${Math.max(6, (r.value / maxRegion) * 100)}%` }}
                          />
                        </div>
                        <span className="text-right text-xs tabular-nums text-muted-foreground @md:w-48 @md:shrink-0">
                          <span className="font-medium text-foreground">{formatBRL(r.value)}</span>
                          {" · "}
                          {t("wonByRegionCount", { count: r.count })}
                        </span>
                      </div>
                      {/* Wide list: the services start under the bar (w-32 + gap-2). Narrow: full width. */}
                      <ul className="flex flex-wrap gap-x-4 gap-y-0.5 text-[11px] text-muted-foreground @md:pl-34">
                        {r.services.map((s) => (
                          <li key={s.key} className="min-w-0 max-w-full truncate">
                            <span className={cn("text-foreground", !s.name && "italic text-muted-foreground")}>
                              {s.name ?? t("noService")}
                            </span>{" "}
                            <span className="tabular-nums">
                              {formatBRL(s.value)} · {t("wonByRegionCount", { count: s.count })}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ul>
                {wonByRegion.noCity ? (
                  <p className="mt-3 text-xs text-muted-foreground">
                    <span className="italic">{t("noCity")}</span>: {formatBRL(wonByRegion.noCity.value)} ·{" "}
                    {t("wonByRegionCount", { count: wonByRegion.noCity.count })}
                  </p>
                ) : null}
              </>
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
            <ul className="@container flex flex-col gap-2.5">
              {leaderboard.slice(0, 6).map((r, i) => (
                <li
                  key={r.userId}
                  className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 @md:flex @md:gap-3"
                >
                  <span className="w-5 shrink-0 text-center text-xs font-semibold text-muted-foreground">{i + 1}</span>
                  <span className="truncate text-sm @md:w-28 @md:shrink-0">{r.name}</span>
                  {/* In a narrow list the bar takes its own row, like the goals above. */}
                  <div className="col-span-3 row-start-2 h-4 overflow-hidden rounded-md bg-muted @md:flex-1">
                    <div className="h-full rounded-md bg-brand/80 transition-all" style={{ width: `${Math.max(4, (r.wonValue / maxLeader) * 100)}%` }} />
                  </div>
                  <span className="text-right text-xs font-medium tabular-nums @md:w-28 @md:shrink-0">{formatBRL(r.wonValue)}</span>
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
                  title={`${fmtMonth(p.month)}: ${formatBRL(p.wonValue)}`}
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
