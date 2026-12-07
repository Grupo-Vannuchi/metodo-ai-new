import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { requireOrgContext } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { guardArea } from "@/lib/page-guards";
import { getPurchaseRequest, requestSupplierOptions } from "@/lib/queries/purchase-requests";
import { requestAllows } from "@/lib/supplies/purchase-request";
import { RequestHistory, RequestSummary } from "@/components/supplies/request-summary";
import { RequestSupplyPanel } from "@/components/supplies/request-supply-panel";
import { Link } from "@/i18n/navigation";
import { resolveLocale } from "@/i18n/routing";

export const dynamic = "force-dynamic";

/**
 * A request on the Suprimentos side (etapa 3 §2): generate a purchase from free lines, refuse or close. The obra's
 * situation does not matter here (a closed obra may still receive what was asked). The obra and the activity only for
 * a member with the Obras screen.
 */
export default async function SupplyRequestPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale: rawLocale, id } = await params;
  const locale = resolveLocale(rawLocale);
  const ctx = await requireOrgContext(locale);
  // Repeated from the layout on purpose (it does not decide whether this page renders).
  await guardArea(ctx, "supplies", locale);
  const t = await getTranslations("supplies.requests");
  const request = await getPurchaseRequest(ctx.organizationId, id, { withObra: canUseScreen(ctx, "obras") });
  if (!request) notFound();
  const counts = { bought: request.bought, total: request.total };
  const canGenerate = requestAllows("generate", request.status, counts);
  const suppliers = canGenerate ? await requestSupplierOptions(ctx.organizationId) : [];

  return (
    <div className="flex flex-col gap-6">
      <Link href="/app/supplies/requests" className="w-fit text-sm text-muted-foreground hover:text-foreground">
        ← {t("backToList")}
      </Link>
      <h1 className="text-2xl font-bold tracking-tight">{`SC ${request.code}`}</h1>
      <RequestSummary request={request} showLines={false} purchaseLinks />
      <RequestSupplyPanel
        requestId={request.id}
        version={request.version}
        items={request.items}
        suppliers={suppliers}
        canGenerate={canGenerate}
        canRefuse={requestAllows("refuse", request.status, counts)}
        canClose={requestAllows("close", request.status, counts)}
      />
      <RequestHistory history={request.history} />
    </div>
  );
}
