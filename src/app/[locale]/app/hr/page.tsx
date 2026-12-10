import { getTranslations } from "next-intl/server";
import { Users, Wallet, UserPlus, Cake, Clock, FileWarning, Plane } from "lucide-react";
import { requireOrgContext } from "@/lib/tenant";
import { hrDashboard } from "@/lib/queries/hr";
import { awayToday } from "@/lib/queries/time-off";
import { Link } from "@/i18n/navigation";
import { formatBRL } from "@/lib/money";
import { cn } from "@/lib/utils";
import { KPI_CARD, KPI_VALUE } from "@/components/ui/kpi";
import { resolveLocale } from "@/i18n/routing";
import { guardArea } from "@/lib/page-guards";

export const dynamic = "force-dynamic";

const fmtDate = (d: Date) => new Date(d).toLocaleDateString("pt-BR");

function Stat({
  icon: Icon,
  label,
  value,
  accent,
}: {
  icon: typeof Users;
  label: string;
  value: string;
  accent?: boolean;
}) {
  return (
    <div className={cn(KPI_CARD, "rounded-xl border border-border bg-card p-5")}>
      <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        <Icon className="size-4" />
        {label}
      </div>
      <p className={cn("mt-2 font-bold", KPI_VALUE["2xl"], accent && "text-brand")}>{value}</p>
    </div>
  );
}

export default async function HrOverviewPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  await guardArea(ctx, "hr", locale);
  const t = await getTranslations("hr");

  const [d, away] = await Promise.all([
    hrDashboard(ctx.organizationId),
    awayToday(ctx.organizationId),
  ]);

  return (
    <div className="flex flex-col gap-6">
      {/* 4 per row only from xl: at 1024 px a quarter leaves ~120 px for the monthly cost. */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat icon={Users} label={t("stat.headcount")} value={String(d.headcount)} />
        <Stat icon={Wallet} label={t("stat.monthlyCost")} value={formatBRL(d.monthlyCost)} accent />
        <Stat icon={UserPlus} label={t("stat.hiredThisMonth")} value={String(d.hiredThisMonth)} />
        <Stat icon={Plane} label={t("stat.awayToday")} value={String(away.length)} />
      </div>

      {/* Who is away right now */}
      {away.length > 0 ? (
        <section className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-5">
          <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
            <Plane className="size-4 text-amber-600" />
            {t("alert.awayToday")}
          </h2>
          <ul className="flex flex-wrap gap-2">
            {away.map((a) => (
              <li key={a.id}>
                <Link
                  href={`/app/hr/employees/${a.employeeId}`}
                  className="flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-1.5 text-sm transition-colors hover:bg-muted"
                >
                  <span className="font-medium">{a.employeeName}</span>
                  <span className="text-xs text-muted-foreground">
                    {t(`timeOff.type.${a.type}`)} · {t("alert.until", { date: fmtDate(a.endDate) })}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-3">
        {/* Birthdays */}
        <section className="rounded-xl border border-border bg-card p-5">
          <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
            <Cake className="size-4 text-brand" />
            {t("alert.birthdays")}
          </h2>
          {d.birthdays.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("alert.noBirthdays")}</p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {d.birthdays.map((b) => (
                <li key={b.id}>
                  <Link
                    href={`/app/hr/employees/${b.id}`}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/20 px-3 py-2 text-sm transition-colors hover:bg-muted"
                  >
                    <span className="truncate">{b.name}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">{t("alert.day", { day: b.day })}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Probation ending */}
        <section className="rounded-xl border border-border bg-card p-5">
          <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
            <Clock className="size-4 text-amber-600" />
            {t("alert.probation")}
          </h2>
          {d.probationEnding.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("alert.noProbation")}</p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {d.probationEnding.map((p) => (
                <li key={p.id}>
                  <Link
                    href={`/app/hr/employees/${p.id}`}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/20 px-3 py-2 text-sm transition-colors hover:bg-muted"
                  >
                    <span className="truncate">{p.name}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">{fmtDate(p.date)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Expiring documents */}
        <section className="rounded-xl border border-border bg-card p-5">
          <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
            <FileWarning className="size-4 text-red-600" />
            {t("alert.expiringDocs")}
          </h2>
          {d.expiringDocs.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("alert.noExpiringDocs")}</p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {d.expiringDocs.map((doc) => (
                <li key={doc.id}>
                  <Link
                    href={`/app/hr/employees/${doc.employeeId}`}
                    className="block rounded-lg border border-border bg-muted/20 px-3 py-2 text-sm transition-colors hover:bg-muted"
                  >
                    <span className="block truncate font-medium">{doc.name}</span>
                    <span className="mt-0.5 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                      <span className="truncate">{doc.employeeName}</span>
                      <span className="shrink-0">{fmtDate(doc.expiresAt)}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
