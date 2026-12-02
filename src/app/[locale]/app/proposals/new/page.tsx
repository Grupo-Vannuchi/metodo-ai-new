import { getTranslations } from "next-intl/server";
import { requireOrgContext } from "@/lib/tenant";
import { hasFeatureByModules } from "@/config/modules";
import { isAssistantConfigured } from "@/lib/assistant/config";
import { proposalFormOptions, proposalPrefillFromOpportunity } from "@/lib/queries/proposals";
import { listProposalTemplateOptions } from "@/lib/queries/proposal-templates";
import { ProposalForm, type ProposalFormDefaults } from "@/components/proposals/proposal-form";
import { ProposalTemplatePicker } from "@/components/proposals/proposal-template-picker";
import { resolveLocale } from "@/i18n/routing";
import { guardArea } from "@/lib/page-guards";

export const dynamic = "force-dynamic";

export default async function NewProposalPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ opportunity?: string }>;
}) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  await guardArea(ctx, "proposals", locale);
  const t = await getTranslations("proposals");

  const oppId = (await searchParams)?.opportunity;
  const [options, prefill, templates] = await Promise.all([
    proposalFormOptions(ctx.organizationId),
    oppId ? proposalPrefillFromOpportunity(ctx.organizationId, oppId) : Promise.resolve(null),
    listProposalTemplateOptions(ctx.organizationId),
  ]);

  const defaults: ProposalFormDefaults = {
    title: prefill?.title ?? "",
    opportunityId: prefill?.opportunityId ?? "",
    companyId: prefill?.companyId ?? "",
    contactId: prefill?.contactId ?? "",
    clientCompany: prefill?.clientCompany ?? "",
    clientName: prefill?.clientName ?? "",
    clientEmail: prefill?.clientEmail ?? "",
    clientPhone: prefill?.clientPhone ?? "",
    clientAddress: "",
    validUntil: "",
    intro: "",
    notes: "",
    status: "DRAFT",
    discount: 0,
    items: prefill?.item
      ? [
          {
            productServiceId: prefill.item.productServiceId,
            name: prefill.item.name,
            description: "",
            quantity: 1,
            unitPrice: prefill.item.unitPrice,
          },
        ]
      : [],
  };

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <h1 className="text-2xl font-bold tracking-tight">{t("form.newTitle")}</h1>
      <ProposalTemplatePicker templates={templates} opportunityId={oppId} />
      <ProposalForm defaults={defaults} options={options} aiScope={hasFeatureByModules(ctx.modules, "assistant") && isAssistantConfigured()} />
    </div>
  );
}
