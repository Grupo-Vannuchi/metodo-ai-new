import { getLocale, getTranslations } from "next-intl/server";
import type { PurchaseRequestStatus } from "@prisma/client";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { OBRA_TZ, formatDay } from "@/lib/obras/dates";
import { REQUEST_SITUATION_STYLE } from "@/components/obras/status-style";
import type { PurchaseRequestDetail, RequestHistoryRow } from "@/lib/queries/purchase-requests";

/**
 * A request, read-only (etapa 3 §1–§2): its situation, who asked and when, the obra and the activity (only when the
 * page brought them: the Obras screen), the date it is needed by and, with `showLines`, each line with the purchase it
 * went to. A purchase links only with `purchaseLinks` (the Suprimentos screen): the others could not open it.
 */
export async function RequestSummary({
  request,
  showLines,
  purchaseLinks,
}: {
  request: PurchaseRequestDetail;
  showLines: boolean;
  purchaseLinks: boolean;
}) {
  const t = await getTranslations("supplies.requests");
  const locale = await getLocale();
  const nf = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 });
  const df = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeZone: OBRA_TZ });
  const showBought = request.situation === "IN_PURCHASE" || request.situation === "CLOSED";
  const fact = "flex flex-col gap-0.5";
  return (
    <section className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4" data-section="request">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span
          className={cn("rounded-full px-2 py-0.5 font-medium", REQUEST_SITUATION_STYLE[request.situation])}
          data-situation={request.situation}
        >
          {t(`situation.${request.situation}`)}
        </span>
        {showBought ? (
          <span className="text-muted-foreground">
            {t("boughtOf", { bought: request.bought, total: request.total })}
          </span>
        ) : null}
      </div>
      <h2 className="text-lg font-semibold">{request.title}</h2>
      <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
        <div className={fact}>
          <dt className="text-xs text-muted-foreground">{t("author")}</dt>
          <dd>
            {request.createdByName ?? "—"} · {df.format(request.createdAt)}
          </dd>
        </div>
        {request.obraLabel ? (
          <div className={fact} data-fact="obra">
            <dt className="text-xs text-muted-foreground">{t("obra")}</dt>
            <dd>{request.obraLabel}</dd>
          </div>
        ) : null}
        {request.activityLabel ? (
          <div className={fact} data-fact="activity">
            <dt className="text-xs text-muted-foreground">{t("activity")}</dt>
            <dd>{request.activityLabel}</dd>
          </div>
        ) : null}
        {request.neededBy ? (
          <div className={fact}>
            <dt className="text-xs text-muted-foreground">{t("neededBy")}</dt>
            <dd>{formatDay(request.neededBy)}</dd>
          </div>
        ) : null}
      </dl>
      {request.notes ? (
        <div className={fact}>
          <p className="text-xs text-muted-foreground">{t("notes")}</p>
          <p className="whitespace-pre-wrap text-sm">{request.notes}</p>
        </div>
      ) : null}
      {showLines ? (
        <div className="flex flex-col gap-2">
          <p className="text-xs text-muted-foreground">{t("lines")}</p>
          <ul className="flex flex-col gap-1">
            {request.items.map((l) => (
              <li
                key={l.id}
                className="flex flex-wrap items-baseline justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm"
                data-bought={l.purchase ? "true" : "false"}
              >
                <span>
                  {l.description}{" "}
                  <span className="tabular-nums text-muted-foreground">
                    {nf.format(l.quantity)}
                    {l.unit ? ` ${l.unit}` : ""}
                  </span>
                </span>
                {l.purchase ? (
                  purchaseLinks ? (
                    <Link href={`/app/supplies/purchases/${l.purchase.id}`} className="text-xs text-brand hover:underline">
                      {t("inPurchase", { code: l.purchase.code ?? "—" })}
                    </Link>
                  ) : (
                    <span className="text-xs text-muted-foreground">
                      {t("inPurchase", { code: l.purchase.code ?? "—" })}
                    </span>
                  )
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

/** Who moved the request and why (refused and closed carry the reason). Nothing when there is no line yet. */
export async function RequestHistory({ history }: { history: RequestHistoryRow[] }) {
  if (history.length === 0) return null;
  const t = await getTranslations("supplies.requests");
  const locale = await getLocale();
  const df = new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short", timeZone: OBRA_TZ });
  const status = (s: string | null) => (s ? t(`status.${s as PurchaseRequestStatus}`) : "—");
  return (
    <section className="flex flex-col gap-2" data-section="history">
      <h2 className="text-base font-semibold">{t("history.title")}</h2>
      <ul className="flex flex-col gap-2 text-sm">
        {history.map((h) => (
          <li key={h.id} className="flex flex-col">
            <span>
              {t("history.line", {
                when: df.format(h.createdAt),
                from: status(h.from),
                to: status(h.to),
                name: h.userName ?? "—",
              })}
            </span>
            {h.note ? <span className="text-xs text-muted-foreground">{t("history.reason", { note: h.note })}</span> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
