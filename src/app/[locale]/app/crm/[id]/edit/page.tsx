import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { requireOrgContext } from "@/lib/tenant";
import { getOpportunity, productServiceOptions } from "@/lib/queries/crm";
import { listPipelinesWithStages } from "@/lib/queries/pipelines";
import { companyOptions } from "@/lib/queries/companies";
import { contactOptions } from "@/lib/queries/contacts";
import { listMembers } from "@/lib/queries/organizations";
import { OpportunityForm } from "@/components/crm/opportunity-form";
import { resolveLocale } from "@/i18n/routing";
import { guardArea } from "@/lib/page-guards";

export const dynamic = "force-dynamic";

const dateStr = (d: Date | null) => (d ? new Date(d).toISOString().slice(0, 10) : "");

export default async function EditOpportunityPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale: rawLocale, id } = await params;
  const locale = resolveLocale(rawLocale);
  const ctx = await requireOrgContext(locale);
  await guardArea(ctx, "crm", locale);
  const t = await getTranslations("crm.opportunity");

  // Every pipeline (not just the default) so the card's own stage is listed and
  // it can be moved to another pipeline.
  const [opp, pipelines, companies, contacts, rawMembers, products] = await Promise.all([
    getOpportunity(ctx.organizationId, id),
    listPipelinesWithStages(ctx.organizationId),
    companyOptions(ctx.organizationId),
    contactOptions(ctx.organizationId),
    listMembers(ctx.organizationId),
    productServiceOptions(ctx.organizationId),
  ]);

  const members = ctx.role === "MEMBER" ? rawMembers.filter(m => m.userId === ctx.userId) : rawMembers;
  if (!opp) notFound();

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t("editTitle")}</h1>
        {opp.code ? <p className="mt-1 text-sm text-muted-foreground">{opp.code}</p> : null}
      </div>

      <OpportunityForm
        id={opp.id}
        defaultValues={{
          title: opp.title,
          value: String(opp.value),
          stageId: opp.stageId,
          status: opp.status,
          companyId: opp.companyId ?? "",
          contactId: opp.contactId ?? "",
          productServiceId: opp.productServiceId ?? "",
          ownerId: opp.ownerId ?? "",
          expectedCloseDate: dateStr(opp.expectedCloseDate),
          notes: opp.notes ?? "",
          outcomeReason: opp.outcomeReason ?? "",
        }}
        pipelines={pipelines}
        companies={companies}
        contacts={contacts}
        members={members.map((m) => ({ id: m.userId, name: m.name }))}
        productServices={products}
        isMemberRole={ctx.role === "MEMBER"}
      />
    </div>
  );
}
