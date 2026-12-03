import { getTranslations } from "next-intl/server";
import { requireOrgContext } from "@/lib/tenant";
import { purchaseFormOptions } from "@/lib/queries/purchases";
import { obraOptions } from "@/lib/queries/obras";
import { canUseScreen } from "@/lib/access";
import { PurchaseForm } from "@/components/supplies/purchase-form";
import { resolveLocale } from "@/i18n/routing";
import { guardArea } from "@/lib/page-guards";

export const dynamic = "force-dynamic";

export default async function NewPurchasePage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  await guardArea(ctx, "supplies", locale);
  const t = await getTranslations("supplies.purchases");
  // The obra field only with the Obras screen (module + member), resolved here.
  const [options, obras] = await Promise.all([
    purchaseFormOptions(ctx.organizationId),
    canUseScreen(ctx, "obras") ? obraOptions(ctx.organizationId) : Promise.resolve(undefined),
  ]);

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-bold tracking-tight">{t("newTitle")}</h1>
      <PurchaseForm options={options} obras={obras} />
    </div>
  );
}
