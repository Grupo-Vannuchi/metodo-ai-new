import { getTranslations } from "next-intl/server";
import { requireOrgContext } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { guardArea } from "@/lib/page-guards";
import { listPurchaseRequests, requestObraOptions } from "@/lib/queries/purchase-requests";
import { REQUEST_FILTERS, type RequestFilter } from "@/lib/supplies/purchase-request";
import { RequestsList } from "@/components/supplies/requests-list";
import { resolveLocale } from "@/i18n/routing";

export const dynamic = "force-dynamic";

/**
 * The requests of every obra, for Suprimentos (etapa 3 §2). Opens on "A comprar" (PENDING). The obra (filter and
 * column) only for a member with the Obras screen (the 3b rule): without it, not even its id goes to the page.
 */
export default async function PurchaseRequestsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ filtro?: string; obra?: string; pagina?: string }>;
}) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  // Repeated from the layout on purpose (it does not decide whether this page renders).
  await guardArea(ctx, "supplies", locale);
  const t = await getTranslations("supplies.requests");
  const sp = await searchParams;
  const filter: RequestFilter = (REQUEST_FILTERS as readonly string[]).includes(sp.filtro ?? "")
    ? (sp.filtro as RequestFilter)
    : "PENDING";
  const withObra = canUseScreen(ctx, "obras");
  const obraId = withObra && sp.obra && sp.obra.length <= 40 ? sp.obra : null;
  const [data, obraOptions] = await Promise.all([
    listPurchaseRequests(ctx.organizationId, { filter, obraId, page: Number(sp.pagina ?? "1"), withObra }),
    withObra ? requestObraOptions(ctx.organizationId) : Promise.resolve(null),
  ]);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t("listTitle")}</h1>
        <p className="mt-1 text-muted-foreground">{t("listSubtitle")}</p>
      </div>
      <RequestsList data={data} filter={filter} obraId={obraId} obraOptions={obraOptions} />
    </div>
  );
}
