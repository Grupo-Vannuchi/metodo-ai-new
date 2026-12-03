import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { requireOrgContext } from "@/lib/tenant";
import { guardArea } from "@/lib/page-guards";
import { getObra } from "@/lib/queries/obras";
import { brasiliaDay } from "@/lib/obras/dates";
import { emptyOccurrence } from "@/lib/validations/occurrence";
import { OccurrenceForm } from "@/components/obras/occurrence-form";
import { redirect } from "@/i18n/navigation";
import { resolveLocale } from "@/i18n/routing";

export const dynamic = "force-dynamic";

/** New occurrence: anyone with the screen, only while the obra is open (createOccurrence checks again). */
export default async function NewOccurrencePage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale: rawLocale, id } = await params;
  const locale = resolveLocale(rawLocale);
  const ctx = await requireOrgContext(locale);
  // Repeated from the layout on purpose (it does not decide whether this page renders).
  await guardArea(ctx, "obras", locale);
  const obra = await getObra(ctx.organizationId, id);
  if (!obra) notFound();
  if (obra.status === "DONE" || obra.status === "ARCHIVED") {
    redirect({ href: `/app/obras/${id}?tab=ocorrencias`, locale });
  }
  const t = await getTranslations("obras.occurrences");
  const today = brasiliaDay();
  return (
    <>
      <p className="text-sm text-muted-foreground">
        {obra.code} · {obra.name}
      </p>
      <h1 className="text-2xl font-bold tracking-tight">{t("newTitle")}</h1>
      <OccurrenceForm obraId={id} defaults={emptyOccurrence(today)} today={today} />
    </>
  );
}
