import { notFound } from "next/navigation";
import { requireOrgContext } from "@/lib/tenant";
import { getPurchaseOrder } from "@/lib/queries/purchases";
import { obraLabel } from "@/lib/queries/obras";
import { canUseScreen } from "@/lib/access";
import { hasFeatureByModules } from "@/config/modules";
import { PurchaseDetail } from "@/components/supplies/purchase-detail";
import { resolveLocale } from "@/i18n/routing";
import { guardArea } from "@/lib/page-guards";
import { getApprovalPolicy, supplyMembers } from "@/lib/queries/purchase-approvals";
import { approvalDecision } from "@/lib/supplies/approval";
import { PURCHASE_PENDING_STATUSES } from "@/lib/supplies/purchase-status";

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
  // Only the approver sees Approve/Return (etapa 3 §3); the action decides again on the server.
  const pending = PURCHASE_PENDING_STATUSES.includes(order.status);
  const [policy, members] = pending
    ? await Promise.all([getApprovalPolicy(ctx.organizationId), supplyMembers(ctx.organizationId)])
    : [null, []];
  const decision = pending ? approvalDecision(policy, members, ctx.userId, order.status, order.total) : null;
  // The obra only for a member with the Obras screen; without it, not even its id goes to the page.
  const canObras = canUseScreen(ctx, "obras");
  const obra =
    canObras && order.obraId ? { id: order.obraId, label: await obraLabel(ctx.organizationId, order.obraId) } : null;

  return (
    <div className="flex flex-col gap-6">
      <PurchaseDetail
        order={canObras ? order : { ...order, obraId: null, activityId: null }}
        obra={obra?.label ? { id: obra.id, label: obra.label } : null}
        hasFinance={hasFeatureByModules(ctx.modules, "finance")}
        approval={decision?.can ? { to: decision.to } : null}
      />
    </div>
  );
}
