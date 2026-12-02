import { getTranslations } from "next-intl/server";
import { Plus } from "lucide-react";
import { requireOrgContext, hasRole } from "@/lib/tenant";
import { requireModule, requireScreen } from "@/lib/access";
import { listObras, obraFilterOptions } from "@/lib/queries/obras";
import { OBRA_STATUS_FILTERS, type ObraStatusFilter } from "@/lib/validations/obra";
import { formatDay } from "@/lib/obras/dates";
import { ObrasToolbar } from "@/components/obras/obras-toolbar";
import { OBRA_STATUS_STYLE } from "@/components/obras/status-style";
import { OpenRow } from "@/components/ui/open-row";
import { buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { resolveLocale } from "@/i18n/routing";

export const dynamic = "force-dynamic";

export default async function ObrasPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ status?: string; company?: string; person?: string; q?: string }>;
}) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  // Repeated from the layout on purpose (it does not decide whether this page renders).
  await requireScreen(ctx, "obras", locale);
  await requireModule(ctx, "obras", locale);
  const t = await getTranslations("obras");

  const sp = await searchParams;
  const status = (OBRA_STATUS_FILTERS as readonly string[]).includes(sp.status ?? "")
    ? (sp.status as ObraStatusFilter)
    : "CURRENT";
  const companyId = sp.company ?? "";
  const personId = sp.person ?? "";
  const q = sp.q ?? "";

  const [obras, filters] = await Promise.all([
    listObras(ctx.organizationId, { status, companyId: companyId || undefined, personId: personId || undefined, q }),
    obraFilterOptions(ctx.organizationId),
  ]);
  const period = (a: Date | null, b: Date | null) => (a || b ? `${formatDay(a)} – ${formatDay(b)}` : "—");

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
          <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>
        {hasRole(ctx.role, "ADMIN") ? (
          <Link href="/app/obras/new" className={buttonVariants()}>
            <Plus className="size-4" />
            {t("newObra")}
          </Link>
        ) : null}
      </div>

      <ObrasToolbar
        status={status}
        companyId={companyId}
        personId={personId}
        q={q}
        companies={filters.companies}
        people={filters.people}
      />

      {obras.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-10 text-center text-muted-foreground">
          {t("empty")}
        </p>
      ) : (
        <>
          {/* Phone: one card per obra, the whole card a link. */}
          <ul className="flex flex-col gap-2 md:hidden">
            {obras.map((o) => (
              <li key={o.id}>
                <Link
                  href={`/app/obras/${o.id}`}
                  className="block rounded-xl border border-border bg-card p-4 transition-colors hover:bg-muted/40"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-medium">
                        <span className="tabular-nums text-muted-foreground">{o.code}</span> · {o.name}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {[o.companyName, [o.city, o.uf].filter(Boolean).join("/")].filter(Boolean).join(" · ") || "—"}
                      </p>
                    </div>
                    <span
                      className={cn("shrink-0 rounded-full px-2 py-0.5 text-xs font-medium", OBRA_STATUS_STYLE[o.status])}
                    >
                      {t(`status.${o.status}`)}
                    </span>
                  </div>
                  <p className="mt-2 text-sm text-muted-foreground">{period(o.startDate, o.endDate)}</p>
                </Link>
              </li>
            ))}
          </ul>

          <div className="overflow-x-auto rounded-xl border border-border bg-card max-md:hidden">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border text-muted-foreground">
                <tr>
                  <th className="px-5 py-3 font-medium">{t("col.code")}</th>
                  <th className="px-5 py-3 font-medium">{t("col.name")}</th>
                  <th className="px-5 py-3 font-medium">{t("col.company")}</th>
                  <th className="px-5 py-3 font-medium">{t("col.lead")}</th>
                  <th className="px-5 py-3 font-medium">{t("col.city")}</th>
                  <th className="px-5 py-3 font-medium">{t("col.period")}</th>
                  <th className="px-5 py-3 font-medium">{t("col.status")}</th>
                </tr>
              </thead>
              <tbody>
                {obras.map((o) => (
                  <OpenRow
                    key={o.id}
                    href={`/app/obras/${o.id}`}
                    title={t("openHint")}
                    className="border-b border-border align-top last:border-0 hover:bg-muted/40"
                  >
                    <td className="px-5 py-3 tabular-nums text-muted-foreground">{o.code}</td>
                    <td className="px-5 py-3 font-medium">
                      <Link href={`/app/obras/${o.id}`} className="hover:underline">
                        {o.name}
                      </Link>
                    </td>
                    <td className="px-5 py-3">{o.companyName ?? "—"}</td>
                    <td className="px-5 py-3">{o.technicalLeadName ?? "—"}</td>
                    <td className="px-5 py-3">{[o.city, o.uf].filter(Boolean).join("/") || "—"}</td>
                    <td className="px-5 py-3 tabular-nums">{period(o.startDate, o.endDate)}</td>
                    <td className="px-5 py-3">
                      <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", OBRA_STATUS_STYLE[o.status])}>
                        {t(`status.${o.status}`)}
                      </span>
                    </td>
                  </OpenRow>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
