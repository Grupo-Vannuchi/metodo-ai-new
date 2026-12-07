import { getTranslations } from "next-intl/server";
import { buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { formatBRL } from "@/lib/money";
import type { PricePeriod } from "@/lib/supplies/price-history";
import type { PriceHistory } from "@/lib/queries/purchase-prices";

const fieldClass =
  "h-10 rounded-lg border border-border bg-card px-3 text-sm focus-visible:border-brand focus-visible:outline-none max-md:h-11";
const approvedOn = (d: Date | null) => (d ? d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" }) : "—");
const qty = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 3 });

/**
 * The prices paid for a catalog item (etapa 3 §4). The filters are a GET form, so the URL keeps them
 * (`?item=&de=&ate=&fornecedor=`). The obra column only when the page asked for it (`withObra`: the Obras screen).
 */
export async function PricesView({
  items,
  suppliers,
  itemId,
  period,
  supplierId,
  history,
  withObra,
}: {
  items: { id: string; label: string }[];
  suppliers: { id: string; name: string }[];
  itemId: string | null;
  period: PricePeriod;
  supplierId: string | null;
  history: PriceHistory | null;
  withObra: boolean;
}) {
  const t = await getTranslations("supplies.prices");
  const filtered = Boolean(period.from || period.to || supplierId);

  return (
    <div className="flex flex-col gap-4">
      {items.length === 0 && !itemId ? (
        <p className="text-sm text-muted-foreground" data-price-state="no-items">
          {t("noItems")}
        </p>
      ) : (
        <form method="get" className="flex flex-wrap items-end gap-2">
          <div className="flex min-w-0 flex-col gap-1 max-sm:w-full">
            <label htmlFor="price-item" className="text-xs text-muted-foreground">
              {t("item")}
            </label>
            <select id="price-item" name="item" required defaultValue={itemId ?? ""} className={fieldClass}>
              <option value="" disabled>
                {t("pickItem")}
              </option>
              {items.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.label}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="price-from" className="text-xs text-muted-foreground">
              {t("from")}
            </label>
            <input id="price-from" type="date" name="de" defaultValue={period.from ?? ""} className={fieldClass} />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="price-to" className="text-xs text-muted-foreground">
              {t("to")}
            </label>
            <input id="price-to" type="date" name="ate" defaultValue={period.to ?? ""} className={fieldClass} />
          </div>
          <div className="flex min-w-0 flex-col gap-1 max-sm:w-full">
            <label htmlFor="price-supplier" className="text-xs text-muted-foreground">
              {t("supplier")}
            </label>
            <select id="price-supplier" name="fornecedor" defaultValue={supplierId ?? ""} className={fieldClass}>
              <option value="">{t("allSuppliers")}</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <button type="submit" className={buttonVariants()}>
            {t("apply")}
          </button>
          {itemId && filtered ? (
            <Link
              href={{ pathname: "/app/supplies/prices", query: { item: itemId } }}
              className={buttonVariants({ variant: "outline" })}
            >
              {t("clear")}
            </Link>
          ) : null}
        </form>
      )}

      {!itemId ? (
        items.length > 0 ? <p className="text-sm text-muted-foreground">{t("pickItem")}</p> : null
      ) : !history ? (
        <p className="text-sm text-muted-foreground" data-price-state="not-found">
          {t("itemNotFound")}
        </p>
      ) : (
        <section className="flex flex-col gap-3" data-price-item={history.item.id}>
          <h2 className="text-lg font-semibold">{history.item.label}</h2>
          {history.summary ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {(
                [
                  ["last", history.summary.last],
                  ["min", history.summary.min],
                  ["max", history.summary.max],
                ] as const
              ).map(([key, value]) => (
                <div
                  key={key}
                  className="rounded-xl border border-border bg-card p-4"
                  data-summary={key}
                  data-value={value.toFixed(2)}
                >
                  <p className="text-xs text-muted-foreground">{t(key)}</p>
                  <p className="text-xl font-semibold tabular-nums">{formatBRL(value)}</p>
                </div>
              ))}
              <div className="rounded-xl border border-border bg-card p-4" data-summary="count" data-value={history.total}>
                <p className="text-xs text-muted-foreground">{t("count")}</p>
                <p className="text-xl font-semibold tabular-nums">{history.total}</p>
              </div>
            </div>
          ) : null}
          {history.rows.length === 0 ? (
            <p className="text-sm text-muted-foreground" data-price-state="empty">
              {t("empty")}
            </p>
          ) : (
            <>
              {history.total > history.rows.length ? (
                <p className="text-sm text-muted-foreground" data-price-truncated={history.total}>
                  {t("truncated", { shown: history.rows.length, total: history.total })}
                </p>
              ) : null}
              <div className="overflow-x-auto rounded-xl border border-border">
                <table className="w-full text-sm">
                  <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 font-medium">{t("colDate")}</th>
                      <th className="px-3 py-2 font-medium">{t("colPurchase")}</th>
                      <th className="px-3 py-2 font-medium">{t("colSupplier")}</th>
                      {withObra ? <th className="px-3 py-2 font-medium">{t("colObra")}</th> : null}
                      <th className="px-3 py-2 text-right font-medium">{t("colQty")}</th>
                      <th className="px-3 py-2 text-right font-medium">{t("colPrice")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.rows.map((r) => (
                      <tr
                        key={r.id}
                        className="border-t border-border"
                        data-price-row={r.id}
                        data-price={r.unitPrice.toFixed(2)}
                      >
                        <td className="whitespace-nowrap px-3 py-2 tabular-nums">{approvedOn(r.approvedAt)}</td>
                        <td className="whitespace-nowrap px-3 py-2">
                          <Link href={`/app/supplies/purchases/${r.purchaseId}`} className="text-brand hover:underline">
                            {`OC ${r.code ?? "—"}`}
                          </Link>
                        </td>
                        <td className="px-3 py-2">{r.supplier ?? t("noSupplier")}</td>
                        {withObra ? (
                          <td className="px-3 py-2" data-obra={r.obra?.id}>
                            {r.obra?.label ?? "—"}
                          </td>
                        ) : null}
                        <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                          {qty.format(r.quantity)}
                          {history.item.unit ? ` ${history.item.unit}` : ""}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{formatBRL(r.unitPrice)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}
