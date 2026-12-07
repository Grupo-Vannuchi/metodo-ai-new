import { getTranslations } from "next-intl/server";
import { requireOrgContext } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { guardArea } from "@/lib/page-guards";
import { priceHistory, pricedItemOptions, priceSupplierOptions } from "@/lib/queries/purchase-prices";
import { pricePeriod } from "@/lib/supplies/price-history";
import { PricesView } from "@/components/supplies/prices-view";
import { resolveLocale } from "@/i18n/routing";

export const dynamic = "force-dynamic";

/** One id from the query string: a repeated parameter arrives as an array and counts as absent. */
const oneId = (v: unknown): string | null => (typeof v === "string" && v.length > 0 && v.length <= 64 ? v : null);

/**
 * The price history (etapa 3 §4): the prices paid for a catalog item, for Suprimentos. The obra of each price only
 * for a member with the Obras screen (the 3b rule): without it, the query does not even read the obra.
 */
export default async function PurchasePricesPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ item?: string; de?: string; ate?: string; fornecedor?: string }>;
}) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  // Repeated from the layout on purpose (it does not decide whether this page renders).
  await guardArea(ctx, "supplies", locale);
  const t = await getTranslations("supplies.prices");
  const sp = await searchParams;
  const itemId = oneId(sp.item);
  const supplierId = oneId(sp.fornecedor);
  const period = pricePeriod(sp.de, sp.ate);
  const withObra = canUseScreen(ctx, "obras");
  const [items, suppliers, history] = await Promise.all([
    pricedItemOptions(ctx.organizationId),
    priceSupplierOptions(ctx.organizationId),
    itemId ? priceHistory(ctx.organizationId, { itemId, ...period, supplierId }, { withObra }) : Promise.resolve(null),
  ]);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
        <p className="mt-1 text-muted-foreground">{t("subtitle")}</p>
      </div>
      <PricesView
        items={items}
        suppliers={suppliers}
        itemId={itemId}
        period={period}
        supplierId={supplierId}
        history={history}
        withObra={withObra}
      />
    </div>
  );
}
