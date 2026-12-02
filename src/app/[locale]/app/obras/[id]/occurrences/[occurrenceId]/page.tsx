import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { requireOrgContext, hasRole } from "@/lib/tenant";
import { guardArea } from "@/lib/page-guards";
import { getOccurrence, listOccurrencePhotos } from "@/lib/queries/occurrences";
import { brasiliaDay } from "@/lib/obras/dates";
import { OCCURRENCE_PHOTOS_MAX } from "@/lib/obras/photo-rules";
import { OccurrenceForm } from "@/components/obras/occurrence-form";
import { OccurrenceActions } from "@/components/obras/occurrence-actions";
import { OccurrencePhotos } from "@/components/obras/occurrence-photos";
import { resolveLocale } from "@/i18n/routing";

export const dynamic = "force-dynamic";

/** One occurrence: edit, photos, resolve/reopen (anyone with the screen), delete (author or ADMIN+). */
export default async function OccurrencePage({
  params,
}: {
  params: Promise<{ locale: string; id: string; occurrenceId: string }>;
}) {
  const { locale: rawLocale, id, occurrenceId } = await params;
  const locale = resolveLocale(rawLocale);
  const ctx = await requireOrgContext(locale);
  // Repeated from the layout on purpose (it does not decide whether this page renders).
  await guardArea(ctx, "obras", locale);
  const [occ, photos] = await Promise.all([
    getOccurrence(ctx.organizationId, id, occurrenceId),
    listOccurrencePhotos(ctx.organizationId, id, occurrenceId),
  ]);
  if (!occ) notFound();
  const t = await getTranslations("obras.occurrences");
  const resolvedOn = occ.resolvedAt?.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
  return (
    <div className="flex flex-col gap-5 pb-12">
      <div className="flex flex-col gap-1">
        <p className="text-sm text-muted-foreground">
          {occ.obra.code} · {occ.obra.name}
        </p>
        <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
        <p className="text-xs text-muted-foreground">
          {[
            occ.createdByName ? t("by", { name: occ.createdByName }) : null,
            resolvedOn ? t("resolvedBy", { day: resolvedOn, name: occ.resolvedByName ?? "—" }) : t("open"),
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
      <OccurrenceActions
        id={occ.id}
        obraId={id}
        resolved={occ.resolvedAt != null}
        canDelete={occ.createdById === ctx.userId || hasRole(ctx.role, "ADMIN")}
      />
      {/* Remount only when the saved content changes (a save, here or by someone else): resolving or adding a photo
          also touches updatedAt, and must not throw away what is being typed. */}
      <OccurrenceForm
        key={JSON.stringify(occ.values)}
        obraId={id}
        id={occ.id}
        defaults={occ.values}
        today={brasiliaDay()}
      />
      <OccurrencePhotos obraId={id} occurrenceId={occ.id} initial={photos} max={OCCURRENCE_PHOTOS_MAX} />
    </div>
  );
}
