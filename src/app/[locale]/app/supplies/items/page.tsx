import { getTranslations } from "next-intl/server";
import { requireOrgContext } from "@/lib/tenant";
import { listSupplyItems } from "@/lib/queries/supply-items";
import { ItemsList } from "@/components/supplies/items-list";
import { resolveLocale } from "@/i18n/routing";
import { guardArea } from "@/lib/page-guards";

export const dynamic = "force-dynamic";

export default async function ItemsPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  await guardArea(ctx, "supplies", locale);
  const t = await getTranslations("supplies.items");
  const items = await listSupplyItems(ctx.organizationId);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
        <p className="mt-1 text-muted-foreground">{t("subtitle")}</p>
      </div>
      <ItemsList items={items} />
    </div>
  );
}
