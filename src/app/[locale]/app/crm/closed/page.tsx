import { getTranslations } from "next-intl/server";
import { requireOrgContext } from "@/lib/tenant";
import { listClosedOpportunities, type ClosedStatusFilter } from "@/lib/queries/crm";
import { ReopenButton } from "@/components/crm/reopen-button";
import { DeleteButton } from "@/components/crm/delete-button";
import { deleteOpportunity } from "@/app/actions/opportunities";
import { OpenRow } from "@/components/ui/open-row";
import { buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { formatBRL } from "@/lib/money";
import { cn } from "@/lib/utils";
import { resolveLocale } from "@/i18n/routing";
import { guardArea } from "@/lib/page-guards";
import { resolveDashboardPeriod } from "@/lib/dashboard-range";
import { CLOSED_PAGE_SIZE, closedListHref, parsePage } from "@/lib/crm/closed-list";

export const dynamic = "force-dynamic";

const FILTERS: ClosedStatusFilter[] = ["ALL", "LOST", "CANCELED", "DECLINED", "WON"];
const STATUS_STYLE: Record<string, string> = {
  WON: "bg-green-500/10 text-green-600",
  LOST: "bg-red-500/10 text-red-600",
  CANCELED: "bg-amber-500/10 text-amber-600",
  DECLINED: "bg-slate-500/10 text-slate-600",
};

type Param = string | string[] | undefined;

export default async function ClosedOpportunitiesPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ status?: Param; period?: Param; from?: Param; to?: Param; pipeline?: Param; page?: Param }>;
}) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  await guardArea(ctx, "crm", locale);
  const t = await getTranslations("crm.closed");
  const to = await getTranslations("crm.opportunity");
  const tc = await getTranslations("crm.common");
  const tb = await getTranslations("crm.board");
  const tp = await getTranslations("pagination");

  const sp = await searchParams;
  const status = (FILTERS.includes(sp.status as ClosedStatusFilter) ? sp.status : "ALL") as ClosedStatusFilter;
  // The period of the URL, by the dashboard's rule (from/to win; an invalid pair shows everything, this screen's
  // default).
  const period = resolveDashboardPeriod(sp, "ALL");
  const list = await listClosedOpportunities(ctx.organizationId, {
    status,
    range: period.range,
    pipelineId: typeof sp.pipeline === "string" ? sp.pipeline : null,
    page: parsePage(sp.page),
  });
  const { rows: opps, total, page, pageCount, funnel } = list;
  const pipelineId = funnel?.id ?? null;
  const href = (s: ClosedStatusFilter, p?: number) => closedListHref({ status: s, period, pipelineId, page: p });

  // The day a closed deal counts at, in Brasília and in the page's language: the server runs in UTC, and 23:30 would
  // show as the next day.
  const dateLocale = locale === "pt" ? "pt-BR" : "en-US";
  const fmtDate = (d: Date) => d.toLocaleDateString(dateLocale, { timeZone: "America/Sao_Paulo" });
  // A "YYYY-MM-DD" of the period: noon UTC is the same day in Brasília.
  const fmtDay = (day: string) => fmtDate(new Date(`${day}T12:00:00Z`));
  // The old ones, closed before closedAt existed, show their last change: an approximate date, said so.
  const closedOnCell = (o: { closedAt: Date | null; closedOn: Date }) =>
    o.closedAt ? (
      fmtDate(o.closedOn)
    ) : (
      <span title={t("approxDate")}>
        <span aria-hidden className="mr-0.5">
          ≈
        </span>
        {fmtDate(o.closedOn)}
        <span className="sr-only"> ({t("approxDate")})</span>
      </span>
    );
  const periodLabel =
    period.kind === "CUSTOM"
      ? `${fmtDay(period.from)} – ${fmtDay(period.to)}`
      : period.kind === "ALL"
        ? null
        : tb(`filters.period.${period.kind}`);
  const navCls = cn(buttonVariants({ variant: "outline", size: "sm" }));

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
          <p className="mt-1 text-muted-foreground">{t("subtitle")}</p>
        </div>
        <Link href="/app/crm" className={buttonVariants({ variant: "outline" })}>
          {to("back")}
        </Link>
      </div>

      <div className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <Link
            key={f}
            href={href(f)}
            className={cn(
              "inline-flex items-center rounded-full border px-3 py-1 text-sm transition-colors max-md:min-h-11",
              f === status
                ? "border-brand bg-brand/10 font-medium text-brand"
                : "border-border text-muted-foreground hover:bg-muted",
            )}
          >
            {t(`filter.${f}`)}
          </Link>
        ))}
      </div>

      {/* The period and the funnel that came from the dashboard's card (or the URL), with a way out. */}
      {periodLabel || funnel ? (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
          {periodLabel ? <span>{t("activePeriod", { period: periodLabel })}</span> : null}
          {periodLabel && funnel ? <span aria-hidden>·</span> : null}
          {funnel ? <span>{t("activeFunnel", { name: funnel.name })}</span> : null}
          <Link
            href={closedListHref({ status })}
            className="inline-flex items-center font-medium text-brand hover:underline max-md:min-h-11"
          >
            {t("clearFilters")}
          </Link>
        </p>
      ) : null}

      {total === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-10 text-center text-muted-foreground">
          {t("empty")}
        </p>
      ) : opps.length === 0 ? (
        // Past the last page (an old link, an edited URL): say so and offer the last one.
        <div className="rounded-xl border border-dashed border-border p-10 text-center text-muted-foreground">
          <p>{t("emptyPage")}</p>
          <Link href={href(status, pageCount)} className="mt-2 inline-block font-medium text-brand hover:underline">
            {t("lastPage")}
          </Link>
        </div>
      ) : (
        <>
          <p className="-mt-2 text-sm text-muted-foreground">{t("total", { count: total })}</p>

          {/* Phone: one card per opportunity (the table's value, status and actions were off screen). */}
          <ul className="flex flex-col gap-2 md:hidden">
            {opps.map((o) => (
              <li key={o.id} className="rounded-xl border border-border bg-card p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    {o.code ? <p className="text-xs tabular-nums text-muted-foreground">{o.code}</p> : null}
                    <Link href={`/app/crm/${o.id}`} className="font-medium hover:underline">
                      {o.title}
                    </Link>
                    {o.companyName || o.contactName ? (
                      <p className="text-xs text-muted-foreground">{[o.companyName, o.contactName].filter(Boolean).join(" · ")}</p>
                    ) : null}
                    {/* Only when there is one of the two (lost and canceled deals often have neither). */}
                    {o.service || o.city ? (
                      <p className="text-xs text-muted-foreground">
                        {t("colService")}: {o.service ?? "—"} · {t("colCity")}: {o.city ?? "—"}
                      </p>
                    ) : null}
                    {o.outcomeReason ? (
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {to("outcomeReason")}: {o.outcomeReason}
                      </p>
                    ) : null}
                  </div>
                  <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-xs font-medium", STATUS_STYLE[o.status])}>
                    {to(`status${o.status}`)}
                  </span>
                </div>
                <div className="mt-2 flex items-center justify-between gap-2 text-sm">
                  <span className="text-muted-foreground">
                    <span className="font-semibold tabular-nums text-brand">{formatBRL(o.value)}</span> · {closedOnCell(o)}
                  </span>
                  <div className="flex items-center gap-1">
                    <ReopenButton id={o.id} label={tc("reopenNamed", { name: o.title })} />
                    <DeleteButton action={deleteOpportunity.bind(null, o.id)} label={tc("deleteNamed", { name: o.title })} />
                  </div>
                </div>
              </li>
            ))}
          </ul>

          <div className="overflow-x-auto rounded-xl border border-border bg-card max-md:hidden">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border text-muted-foreground">
                <tr>
                  <th className="px-5 py-3 font-medium">{t("colOpp")}</th>
                  {/* Below xl (the sidebar takes ~260px), the two go under the title: the actions stay in view. */}
                  <th className="px-5 py-3 font-medium max-xl:hidden">{t("colService")}</th>
                  <th className="px-5 py-3 font-medium max-xl:hidden">{t("colCity")}</th>
                  <th className="px-5 py-3 font-medium">{t("colValue")}</th>
                  <th className="px-5 py-3 font-medium">{t("colStatus")}</th>
                  <th className="px-5 py-3 font-medium">{t("colClosedAt")}</th>
                  <th className="px-5 py-3" />
                </tr>
              </thead>
              <tbody>
                {opps.map((o) => (
                  <OpenRow
                    key={o.id}
                    href={`/app/crm/${o.id}`}
                    title={t("openHint")}
                    className="border-b border-border last:border-0 align-top hover:bg-muted/40"
                  >
                    <td className="px-5 py-3">
                      <div className="flex flex-col">
                        <span className="font-medium">
                          {o.code ? <span className="mr-2 text-xs tabular-nums text-muted-foreground">{o.code}</span> : null}
                          {/* A real link: the row's click is mouse-only. */}
                          <Link href={`/app/crm/${o.id}`} className="hover:underline">
                            {o.title}
                          </Link>
                        </span>
                        {o.companyName || o.contactName ? (
                          <span className="text-xs text-muted-foreground">
                            {[o.companyName, o.contactName].filter(Boolean).join(" · ")}
                          </span>
                        ) : null}
                        {o.service || o.city ? (
                          <span className="text-xs text-muted-foreground xl:hidden">
                            {t("colService")}: {o.service ?? "—"} · {t("colCity")}: {o.city ?? "—"}
                          </span>
                        ) : null}
                        {o.outcomeReason ? (
                          <span className="mt-0.5 text-xs text-muted-foreground">
                            {to("outcomeReason")}: {o.outcomeReason}
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td className="px-5 py-3 text-muted-foreground max-xl:hidden">{o.service ?? "—"}</td>
                    <td className="px-5 py-3 text-muted-foreground max-xl:hidden">{o.city ?? "—"}</td>
                    <td className="px-5 py-3 font-semibold tabular-nums text-brand">{formatBRL(o.value)}</td>
                    <td className="px-5 py-3">
                      <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", STATUS_STYLE[o.status])}>
                        {to(`status${o.status}`)}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-muted-foreground">{closedOnCell(o)}</td>
                    <td className="px-5 py-3">
                      <div className="flex items-center justify-end gap-2">
                        <ReopenButton id={o.id} label={tc("reopenNamed", { name: o.title })} />
                        <DeleteButton action={deleteOpportunity.bind(null, o.id)} label={tc("deleteNamed", { name: o.title })} />
                      </div>
                    </td>
                  </OpenRow>
                ))}
              </tbody>
            </table>
          </div>

          {/* Pages by link, rendered on the server: no remembered page (the client Pagination restores one per
              path). */}
          {pageCount > 1 ? (
            <nav aria-label={tp("label")} className="flex flex-wrap items-center justify-between gap-3 text-sm">
              <p className="text-muted-foreground">
                {tp("showing", {
                  from: (page - 1) * CLOSED_PAGE_SIZE + 1,
                  to: Math.min(page * CLOSED_PAGE_SIZE, total),
                  total,
                })}
              </p>
              <div className="flex items-center gap-2">
                {page > 1 ? (
                  <Link href={href(status, page - 1)} className={navCls}>
                    {tp("prev")}
                  </Link>
                ) : (
                  <span aria-disabled="true" className={cn(navCls, "pointer-events-none opacity-50")}>
                    {tp("prev")}
                  </span>
                )}
                <span aria-current="page" className="px-2 tabular-nums">
                  {tp("page", { page, total: pageCount })}
                </span>
                {page < pageCount ? (
                  <Link href={href(status, page + 1)} className={navCls}>
                    {tp("next")}
                  </Link>
                ) : (
                  <span aria-disabled="true" className={cn(navCls, "pointer-events-none opacity-50")}>
                    {tp("next")}
                  </span>
                )}
              </div>
            </nav>
          ) : null}
        </>
      )}
    </div>
  );
}
