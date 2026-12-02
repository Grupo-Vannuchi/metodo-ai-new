import { getTranslations } from "next-intl/server";
import { requireOrgContext, hasRole } from "@/lib/tenant";
import { requireModule, requireScreen } from "@/lib/access";
import { obraFormOptions } from "@/lib/queries/obras";
import { EMPTY_OBRA_FORM } from "@/lib/validations/obra";
import { ObraForm } from "@/components/obras/obra-form";
import { redirect } from "@/i18n/navigation";
import { resolveLocale } from "@/i18n/routing";

export const dynamic = "force-dynamic";

/** New obra: OWNER/ADMIN only (createObra checks again). */
export default async function NewObraPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  await requireScreen(ctx, "obras", locale);
  await requireModule(ctx, "obras", locale);
  if (!hasRole(ctx.role, "ADMIN")) redirect({ href: "/app/obras", locale });
  const t = await getTranslations("obras");
  const options = await obraFormOptions(ctx.organizationId);
  return (
    <>
      <h1 className="text-2xl font-bold tracking-tight">{t("form.newTitle")}</h1>
      <ObraForm defaults={EMPTY_OBRA_FORM} options={options} />
    </>
  );
}
