import { getTranslations } from "next-intl/server";
import { requireOrgContext } from "@/lib/tenant";
import { guardArea } from "@/lib/page-guards";
import { canUseScreen } from "@/lib/access";
import { buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { resolveLocale } from "@/i18n/routing";

export const dynamic = "force-dynamic";

/** The budget list. 7b: the empty state only; the budgets arrive in 7c (spec 2026-12-08 §3). */
export default async function OrcamentosPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = resolveLocale((await params).locale);
  const ctx = await requireOrgContext(locale);
  // Repeated from the layout on purpose (it does not decide whether this page renders).
  await guardArea(ctx, "orcamentos", locale);
  const t = await getTranslations("orcamentos");

  return (
    <>
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
        <p className="text-sm text-muted-foreground">{t("subtitle")}</p>
      </div>
      <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border p-10 text-center text-muted-foreground">
        <p>{t("empty")}</p>
        {canUseScreen(ctx, "sinapi") ? (
          <Link href="/app/sinapi" className={buttonVariants({ variant: "outline" })}>
            {t("goSinapi")}
          </Link>
        ) : null}
      </div>
    </>
  );
}
