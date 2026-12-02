import { getTranslations } from "next-intl/server";
import { ChevronRight } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { formatDay } from "@/lib/obras/dates";
import { RDO_STATUS_STYLE } from "@/components/obras/status-style";
import type { RdoRow } from "@/lib/queries/rdos";

/** The RDOs of an obra (server component): number, day, status, labor and author; each row opens the RDO. */
export async function RdoList({ obraId, rows }: { obraId: string; rows: RdoRow[] }) {
  const t = await getTranslations("obras.rdo");
  if (rows.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
        {t("empty")}
      </p>
    );
  }
  return (
    <ul className="flex flex-col gap-2">
      {rows.map((r) => (
        <li key={r.id}>
          <Link
            href={`/app/obras/${obraId}/rdo/${r.id}`}
            className="flex items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 transition-colors hover:bg-muted/40"
          >
            <div className="min-w-0 flex-1">
              <p className="font-medium">
                {t("numberDay", { number: r.number, day: formatDay(r.date) })}
              </p>
              <p className="text-xs text-muted-foreground">
                {t("laborCount", { count: r.laborTotal })}
                {r.createdByName ? ` · ${t("by", { name: r.createdByName })}` : ""}
              </p>
            </div>
            <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-xs font-medium", RDO_STATUS_STYLE[r.status])}>
              {t(`status.${r.status}`)}
            </span>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
          </Link>
        </li>
      ))}
    </ul>
  );
}
