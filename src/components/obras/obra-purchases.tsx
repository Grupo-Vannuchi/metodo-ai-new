import { getTranslations } from "next-intl/server";
import { Plus } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { formatDay } from "@/lib/obras/dates";
import { formatBRL } from "@/lib/money";
import { cn } from "@/lib/utils";
import { REQUEST_SITUATION_STYLE } from "@/components/obras/status-style";
import { statusBadgeCls } from "@/components/supplies/purchase-status";
import type { ObraPurchaseRow, RequestRow } from "@/lib/queries/purchase-requests";

const createdOn = (d: Date) => d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });

/**
 * The Compras tab of the obra (etapa 3 §1–§2): its requests with their situation, then its purchases (from a request or
 * made directly with the obra). A purchase's total shows only when the query brought it (supplies or OWNER/ADMIN); its
 * code links only with the supplies screen (`canOpenPurchases`): the others could not open it.
 */
export async function ObraPurchases({
  obraId,
  requests,
  purchases,
  canCreate,
  canOpenPurchases,
}: {
  obraId: string;
  requests: RequestRow[];
  purchases: ObraPurchaseRow[];
  canCreate: boolean;
  canOpenPurchases: boolean;
}) {
  const t = await getTranslations("supplies.requests");
  const tp = await getTranslations("supplies.purchases");
  const card = "flex flex-col gap-1 rounded-xl border border-border bg-card p-4";
  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3" data-section="requests">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">{t("requestsTitle")}</h2>
          {canCreate ? (
            <Link href={`/app/obras/${obraId}/requests/new`} className={cn(buttonVariants(), "w-fit")}>
              <Plus className="size-4" />
              {t("new")}
            </Link>
          ) : null}
        </div>
        {canCreate ? null : <p className="text-xs text-muted-foreground">{t("closedHint")}</p>}
        {requests.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("empty")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {requests.map((r) => (
              <li key={r.id}>
                <Link href={`/app/obras/${obraId}/requests/${r.id}`} className={cn(card, "hover:bg-muted/40")}>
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
                  <span className="text-xs text-muted-foreground">
                    {t("by", { name: r.createdByName ?? "—", day: createdOn(r.createdAt) })}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-3" data-section="purchases">
        <h2 className="text-base font-semibold">{t("purchasesTitle")}</h2>
        {purchases.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("purchasesEmpty")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {purchases.map((p) => {
              const body = (
                <>
                  <span className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-medium">{p.code ? `OC ${p.code}` : tp("noCode")}</span>
                    <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-medium", statusBadgeCls[p.status])}>
                      {tp(`status.${p.status}`)}
                    </span>
                  </span>
                  <span className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                    <span>{p.supplierName ?? tp("noSupplier")}</span>
                    {p.expectedAt ? <span>{t("expected", { day: formatDay(p.expectedAt) })}</span> : null}
                    {p.total !== undefined ? (
                      <span className="font-semibold tabular-nums text-foreground" data-purchase-total>
                        {formatBRL(p.total)}
                      </span>
                    ) : null}
                  </span>
                </>
              );
              return (
                <li key={p.id}>
                  {canOpenPurchases ? (
                    <Link href={`/app/supplies/purchases/${p.id}`} className={cn(card, "hover:bg-muted/40")}>
                      {body}
                    </Link>
                  ) : (
                    <div className={card}>{body}</div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
