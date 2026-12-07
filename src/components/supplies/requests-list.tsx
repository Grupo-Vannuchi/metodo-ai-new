import { getTranslations } from "next-intl/server";
import { buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { formatDay } from "@/lib/obras/dates";
import { REQUEST_SITUATION_STYLE } from "@/components/obras/status-style";
import { REQUEST_FILTERS, type RequestFilter } from "@/lib/supplies/purchase-request";
import type { RequestPage } from "@/lib/queries/purchase-requests";

const selectClass =
  "h-10 rounded-lg border border-border bg-card px-3 text-sm focus-visible:border-brand focus-visible:outline-none max-md:h-11";
const createdOn = (d: Date) => d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

/**
 * The Suprimentos list of requests (etapa 3 §2). Filters and pages are links, so the URL keeps them
 * (`?filtro=&obra=&pagina=`); changing the filter goes back to page 1. The obra filter and each row's obra only when the
 * page brought them (`obraOptions` and `row.obra`: the Obras screen).
 */
export async function RequestsList({
  data,
  filter,
  obraId,
  obraOptions,
}: {
  data: RequestPage;
  filter: RequestFilter;
  obraId: string | null;
  obraOptions: { id: string; label: string }[] | null;
}) {
  const t = await getTranslations("supplies.requests");
  const href = (q: { filtro?: RequestFilter; pagina?: number }) => ({
    pathname: "/app/supplies/requests",
    query: {
      filtro: q.filtro ?? filter,
      ...(obraId ? { obra: obraId } : {}),
      ...(q.pagina && q.pagina > 1 ? { pagina: String(q.pagina) } : {}),
    },
  });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <nav className="flex flex-wrap gap-1" aria-label={t("listTitle")}>
          {REQUEST_FILTERS.map((f) => (
            <Link
              key={f}
              href={href({ filtro: f })}
              aria-current={f === filter ? "page" : undefined}
              data-filter={f}
              className={cn(
                "rounded-full border px-3 py-1 text-sm max-md:inline-flex max-md:min-h-11 max-md:items-center",
                f === filter
                  ? "border-brand bg-brand/10 font-medium text-brand"
                  : "border-border text-muted-foreground hover:bg-muted",
              )}
            >
              {t(`filter.${f}`)}
            </Link>
          ))}
        </nav>
        {obraOptions ? (
          <form method="get" className="flex items-end gap-2">
            <input type="hidden" name="filtro" value={filter} />
            <div className="flex flex-col gap-1">
              <label htmlFor="req-obra" className="text-xs text-muted-foreground">
                {t("obraFilter")}
              </label>
              <select id="req-obra" name="obra" defaultValue={obraId ?? ""} className={selectClass}>
                <option value="">{t("allObras")}</option>
                {obraOptions.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
            <button type="submit" className={buttonVariants({ variant: "outline" })}>
              {t("apply")}
            </button>
          </form>
        ) : null}
      </div>

      {data.rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("listEmpty")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {data.rows.map((r) => (
            <li key={r.id}>
              <Link
                href={`/app/supplies/requests/${r.id}`}
                className="flex flex-col gap-1 rounded-xl border border-border bg-card p-4 hover:bg-muted/40"
                data-request={r.code}
              >
                <span className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="tabular-nums text-muted-foreground">{`SC ${r.code}`}</span>
                  <span
                    className={cn("rounded-full px-2 py-0.5 font-medium", REQUEST_SITUATION_STYLE[r.situation])}
                    data-situation={r.situation}
                  >
                    {t(`situation.${r.situation}`)}
                  </span>
                  {r.situation === "IN_PURCHASE" || r.situation === "CLOSED" ? (
                    <span className="text-muted-foreground">{t("boughtOf", { bought: r.bought, total: r.total })}</span>
                  ) : null}
                  {r.neededBy ? (
                    <span className="text-muted-foreground">{t("neededByShort", { day: formatDay(r.neededBy) })}</span>
                  ) : null}
                </span>
                <span className="line-clamp-2 text-sm font-medium">{r.title}</span>
                <span className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                  {r.obra ? <span data-obra={r.obra.id}>{r.obra.label}</span> : null}
                  <span>{t("by", { name: r.createdByName ?? "—", day: createdOn(r.createdAt) })}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}

      {data.pages > 1 ? (
        <nav aria-label={t("pagesLabel")} className="flex items-center justify-between gap-2 text-sm">
          {data.page > 1 ? (
            <Link href={href({ pagina: data.page - 1 })} className={buttonVariants({ variant: "outline", size: "sm" })}>
              {t("prev")}
            </Link>
          ) : (
            <span />
          )}
          <span className="text-muted-foreground" data-page={data.page}>
            {t("pageOf", { page: data.page, pages: data.pages })}
          </span>
          {data.page < data.pages ? (
            <Link href={href({ pagina: data.page + 1 })} className={buttonVariants({ variant: "outline", size: "sm" })}>
              {t("next")}
            </Link>
          ) : (
            <span />
          )}
        </nav>
      ) : null}
    </div>
  );
}
