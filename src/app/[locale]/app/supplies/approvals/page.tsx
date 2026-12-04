import { getTranslations } from "next-intl/server";
import { requireOrgContext, hasRole } from "@/lib/tenant";
import { approvalSettings } from "@/lib/queries/purchase-approvals";
import { ApprovalPolicyForm } from "@/components/supplies/approval-policy-form";
import { resolveLocale } from "@/i18n/routing";
import { guardArea } from "@/lib/page-guards";

export const dynamic = "force-dynamic";

/** Who approves the company's purchases (etapa 3 §3). Everyone with Suprimentos sees it; OWNER/ADMIN edit. */
export default async function PurchaseApprovalsPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  await guardArea(ctx, "supplies", locale);
  const t = await getTranslations("supplies.approvals");
  const data = await approvalSettings(ctx.organizationId);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
        <p className="mt-1 text-muted-foreground">{t("subtitle")}</p>
      </div>
      <ApprovalPolicyForm members={data.members} policy={data.policy} canEdit={hasRole(ctx.role, "ADMIN")} />
    </div>
  );
}
