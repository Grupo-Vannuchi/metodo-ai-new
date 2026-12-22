import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { requireOrgContext, hasRole } from "@/lib/tenant";
import { guardArea } from "@/lib/page-guards";
import { getObra, obraFormOptions } from "@/lib/queries/obras";
import { obraHasContract } from "@/lib/queries/obra-contracts";
import { dateToDay } from "@/lib/obras/dates";
import type { ObraFormValues } from "@/lib/validations/obra";
import { ObraForm } from "@/components/obras/obra-form";
import { redirect } from "@/i18n/navigation";
import { resolveLocale } from "@/i18n/routing";

export const dynamic = "force-dynamic";

/** Edit an obra: OWNER/ADMIN only (updateObra checks again). */
export default async function EditObraPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale: rawLocale, id } = await params;
  const locale = resolveLocale(rawLocale);
  const ctx = await requireOrgContext(locale);
  await guardArea(ctx, "obras", locale);
  if (!hasRole(ctx.role, "ADMIN")) redirect({ href: `/app/obras/${id}`, locale });
  const t = await getTranslations("obras");
  const [obra, options, hasContract] = await Promise.all([
    getObra(ctx.organizationId, id),
    obraFormOptions(ctx.organizationId),
    obraHasContract(ctx.organizationId, id),
  ]);
  if (!obra) notFound();

  const defaults: ObraFormValues = {
    name: obra.name,
    status: obra.status,
    companyId: obra.companyId ?? "",
    contactId: obra.contactId ?? "",
    technicalLeadId: obra.technicalLeadId ?? "",
    foremanId: obra.foremanId ?? "",
    artNumber: obra.artNumber ?? "",
    zip: obra.zip ?? "",
    street: obra.street ?? "",
    number: obra.number ?? "",
    complement: obra.complement ?? "",
    neighborhood: obra.neighborhood ?? "",
    city: obra.city ?? "",
    uf: obra.uf ?? "",
    startDate: obra.startDate ? dateToDay(obra.startDate) : "",
    endDate: obra.endDate ? dateToDay(obra.endDate) : "",
    workStart: obra.workStart ?? "",
    workEnd: obra.workEnd ?? "",
    contractValue: obra.contractValue,
    notes: obra.notes ?? "",
    // The origin never changes: updateObra ignores it.
    opportunityId: "",
  };

  return (
    <>
      <h1 className="text-2xl font-bold tracking-tight">{t("form.editTitle")}</h1>
      <ObraForm id={obra.id} defaults={defaults} options={options} contractLocked={hasContract} />
    </>
  );
}
