import { getTranslations } from "next-intl/server";
import { requireOrgContext } from "@/lib/tenant";
import { assetFormOptions } from "@/lib/queries/assets";
import { AssetForm } from "@/components/supplies/asset-form";
import { resolveLocale } from "@/i18n/routing";
import { guardArea } from "@/lib/page-guards";

export const dynamic = "force-dynamic";

export default async function NewAssetPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  await guardArea(ctx, "supplies", locale);
  const t = await getTranslations("supplies.assets");
  const options = await assetFormOptions(ctx.organizationId);

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-bold tracking-tight">{t("newTitle")}</h1>
      <AssetForm options={options} />
    </div>
  );
}
