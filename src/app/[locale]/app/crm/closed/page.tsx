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

export const dynamic = "force-dynamic";

const FILTERS: ClosedStatusFilter[] = ["ALL", "LOST", "CANCELED", "DECLINED", "WON"];
const STATUS_STYLE: Record<string, string> = {
  WON: "bg-green-500/10 text-green-600",
  LOST: "bg-red-500/10 text-red-600",
  CANCELED: "bg-amber-500/10 text-amber-600",
  DECLINED: "bg-slate-500/10 text-slate-600",
};

export default async function ClosedOpportunitiesPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ status?: string }>;
}) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  await guardArea(ctx, "crm", locale);
  const t = await getTranslations("crm.closed");
  const to = await getTranslations("crm.opportunity");
  const tc = await getTranslations("crm.common");

  const raw = (await searchParams)?.status;
  const status = (FILTERS.includes(raw as ClosedStatusFilter) ? raw : "ALL") as ClosedStatusFilter;
  const { rows: opps } = await listClosedOpportunities(ctx.organizationId, { status });

  const fmtDate = (d: Date | null) => (d ? new Date(d).toLocaleDateString("pt-BR") : "—");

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
            href={`/app/crm/closed?status=${f}`}
            className={cn(
              "rounded-full border px-3 py-1 text-sm transition-colors",
              f === status
                ? "border-brand bg-brand/10 font-medium text-brand"
                : "border-border text-muted-foreground hover:bg-muted",
            )}
          >
            {t(`filter.${f}`)}
          </Link>
        ))}
      </div>

      {opps.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-10 text-center text-muted-foreground">
          {t("empty")}
        </p>
      ) : (
        <>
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
                  <span className="font-semibold tabular-nums text-brand">{formatBRL(o.value)}</span> · {fmtDate(o.closedAt)}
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
                      {o.outcomeReason ? (
                        <span className="mt-0.5 text-xs text-muted-foreground">
                          {to("outcomeReason")}: {o.outcomeReason}
                        </span>
                      ) : null}
                    </div>
                  </td>
                  <td className="px-5 py-3 font-semibold tabular-nums text-brand">{formatBRL(o.value)}</td>
                  <td className="px-5 py-3">
                    <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", STATUS_STYLE[o.status])}>
                      {to(`status${o.status}`)}
                    </span>
                  </td>
                  <td className="px-5 py-3 text-muted-foreground">{fmtDate(o.closedAt)}</td>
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
        </>
      )}
    </div>
  );
}
