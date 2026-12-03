import { getTranslations } from "next-intl/server";
import { Plus } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { formatDay } from "@/lib/obras/dates";
import { formatBRL } from "@/lib/money";
import { cn } from "@/lib/utils";
import { OCCURRENCE_KIND_STYLE } from "@/components/obras/status-style";
import type { OccurrenceRow } from "@/lib/queries/occurrences";

/**
 * The Ocorrências tab: open ones first; "New occurrence" only while the obra is open. `date` is a @db.Date (UTC
 * midnight of the day: formatDay); `resolvedAt` is an instant (the Brasília day by its time zone).
 */
export async function OccurrenceList({
  obraId,
  rows,
  canCreate,
}: {
  obraId: string;
  rows: OccurrenceRow[];
  canCreate: boolean;
}) {
  const t = await getTranslations("obras.occurrences");
  return (
    <div className="flex flex-col gap-4">
      {canCreate ? (
        <Link href={`/app/obras/${obraId}/occurrences/new`} className={cn(buttonVariants(), "w-fit")}>
          <Plus className="size-4" />
          {t("new")}
        </Link>
      ) : (
        <p className="text-xs text-muted-foreground">{t("closedHint")}</p>
      )}
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("empty")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((o) => (
            <li key={o.id}>
              <Link
                href={`/app/obras/${obraId}/occurrences/${o.id}`}
                className="flex flex-col gap-1 rounded-xl border border-border bg-card p-4 hover:bg-muted/40"
              >
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className={cn("rounded-full px-2 py-0.5 font-medium", OCCURRENCE_KIND_STYLE[o.kind])}>
                    {t(`kind.${o.kind}`)}
                  </span>
                  <span className="tabular-nums text-muted-foreground">{formatDay(o.date)}</span>
                  <span className={o.resolvedAt ? "text-green-600" : "text-amber-600"}>
                    {o.resolvedAt
                      ? t("resolvedOn", {
                          day: o.resolvedAt.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" }),
                        })
                      : t("open")}
                  </span>
                </div>
                <p className="line-clamp-2 text-sm">{o.description}</p>
                <p className="text-xs text-muted-foreground">
                  {[
                    o.impactDays != null ? t("impactDaysValue", { days: o.impactDays }) : null,
                    o.impactValue != null ? t("impactValueValue", { value: formatBRL(o.impactValue) }) : null,
                    o.photoCount > 0 ? t("photoCount", { count: o.photoCount }) : null,
                    o.createdByName ? t("by", { name: o.createdByName }) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
