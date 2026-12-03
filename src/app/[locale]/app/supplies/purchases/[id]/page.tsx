import { notFound } from "next/navigation";
import { requireOrgContext } from "@/lib/tenant";
import { getPurchaseOrder } from "@/lib/queries/purchases";
import { obraLabel } from "@/lib/queries/obras";
import { canUseScreen } from "@/lib/access";
import { hasFeatureByModules } from "@/config/modules";
import { PurchaseDetail } from "@/components/supplies/purchase-detail";
import { resolveLocale } from "@/i18n/routing";
import { guardArea } from "@/lib/page-guards";

export const dynamic = "force-dynamic";

export default async function PurchaseDetailPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale: rawLocale, id } = await params;
  const locale = resolveLocale(rawLocale);
  const ctx = await requireOrgContext(locale);
  await guardArea(ctx, "supplies", locale);
  const order = await getPurchaseOrder(ctx.organizationId, id);
  if (!order) notFound();
  // The obra only for a member with the Obras screen; without it, not even its id goes to the page.
  const canObras = canUseScreen(ctx, "obras");
  const obra =
    canObras && order.obraId ? { id: order.obraId, label: await obraLabel(ctx.organizationId, order.obraId) } : null;

  return (
    <div className="flex flex-col gap-6">
      <PurchaseDetail
        order={canObras ? order : { ...order, obraId: null }}
        obra={obra?.label ? { id: obra.id, label: obra.label } : null}
        hasFinance={hasFeatureByModules(ctx.modules, "finance")}
      />
    </div>
  );
}
