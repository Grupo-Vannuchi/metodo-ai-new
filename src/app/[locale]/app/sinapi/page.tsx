import { getTranslations } from "next-intl/server";
import { requireOrgContext } from "@/lib/tenant";
import { guardArea } from "@/lib/page-guards";
import { resolveLocale } from "@/i18n/routing";

export const dynamic = "force-dynamic";

/** "Tabelas SINAPI" (spec 2026-12-08 §2). The upload arrives in 7b-2. */
export default async function SinapiPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  // Repeated from the layout on purpose (it does not decide whether this page renders).
  await guardArea(ctx, "sinapi", locale);
  const t = await getTranslations("sinapi");

  return (
    <>
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
        <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
      </div>
      <p className="rounded-xl border border-dashed border-border p-10 text-center text-muted-foreground">
        {t("empty")}
      </p>
    </>
  );
}
