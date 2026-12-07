import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { requireOrgContext } from "@/lib/tenant";
import { guardArea } from "@/lib/page-guards";
import { hasModule } from "@/config/modules";
import { getObra } from "@/lib/queries/obras";
import { requestActivityOptions } from "@/lib/queries/purchase-requests";
import { brasiliaDay } from "@/lib/obras/dates";
import { EMPTY_REQUEST } from "@/lib/validations/purchase-request";
import { PurchaseRequestForm } from "@/components/obras/purchase-request-form";
import { redirect } from "@/i18n/navigation";
import { resolveLocale } from "@/i18n/routing";

export const dynamic = "force-dynamic";

/**
 * New purchase request (etapa 3 §1): the Obras screen, the company with Suprimentos, the obra open. The action checks
 * all of it again.
 */
export default async function NewPurchaseRequestPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale: rawLocale, id } = await params;
  const locale = resolveLocale(rawLocale);
  const ctx = await requireOrgContext(locale);
  // Repeated from the layout on purpose (it does not decide whether this page renders).
  await guardArea(ctx, "obras", locale);
  if (!hasModule(ctx.modules, "supplies")) notFound();
  const obra = await getObra(ctx.organizationId, id);
  if (!obra) notFound();
  if (obra.status === "DONE" || obra.status === "ARCHIVED") {
    redirect({ href: `/app/obras/${id}?tab=compras`, locale });
  }
  const t = await getTranslations("supplies.requests");
  const activities = await requestActivityOptions(ctx.organizationId, obra.id);
  return (
    <>
      <p className="text-sm text-muted-foreground">
        {obra.code} · {obra.name}
      </p>
      <h1 className="text-2xl font-bold tracking-tight">{t("newTitle")}</h1>
      <PurchaseRequestForm obraId={obra.id} defaults={EMPTY_REQUEST} activities={activities} today={brasiliaDay()} />
    </>
  );
}
