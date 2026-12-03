import { getTranslations } from "next-intl/server";
import { requireOrgContext, hasRole } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { getOpportunity } from "@/lib/queries/crm";
import { guardArea } from "@/lib/page-guards";
import { obraFormOptions } from "@/lib/queries/obras";
import { EMPTY_OBRA_FORM } from "@/lib/validations/obra";
import { ObraForm } from "@/components/obras/obra-form";
import { redirect } from "@/i18n/navigation";
import { resolveLocale } from "@/i18n/routing";

export const dynamic = "force-dynamic";

/**
 * New obra: OWNER/ADMIN only (createObra checks again). `?opp=<id>` (the "Criar obra" of a won opportunity) fills
 * the form from the opportunity, read only with the CRM screen and only when it is this company's; otherwise the form
 * opens empty.
 */
export default async function NewObraPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ opp?: string }>;
}) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  await guardArea(ctx, "obras", locale);
  if (!hasRole(ctx.role, "ADMIN")) redirect({ href: "/app/obras", locale });
  const t = await getTranslations("obras");
  const oppId = (await searchParams).opp;
  const [options, opp] = await Promise.all([
    obraFormOptions(ctx.organizationId),
    oppId && canUseScreen(ctx, "crm") ? getOpportunity(ctx.organizationId, oppId) : Promise.resolve(null),
  ]);
  const defaults = opp
    ? {
        ...EMPTY_OBRA_FORM,
        name: opp.title.slice(0, 160),
        companyId: opp.companyId ?? "",
        contactId: opp.contactId ?? "",
        contractValue: opp.value > 0 ? opp.value : null,
        opportunityId: opp.id,
      }
    : EMPTY_OBRA_FORM;
  return (
    <>
      <h1 className="text-2xl font-bold tracking-tight">{t("form.newTitle")}</h1>
      <ObraForm defaults={defaults} options={options} />
    </>
  );
}
