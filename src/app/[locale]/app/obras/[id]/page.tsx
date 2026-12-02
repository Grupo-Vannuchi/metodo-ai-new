import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { Pencil } from "lucide-react";
import { requireOrgContext, hasRole } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { guardArea } from "@/lib/page-guards";
import { getObra, listObraDocuments } from "@/lib/queries/obras";
import { listRdos, obraRdoStats } from "@/lib/queries/rdos";
import { listOccurrences, openOccurrenceCount } from "@/lib/queries/occurrences";
import { listObraTimeline } from "@/lib/queries/obra-timeline";
import { brasiliaDay, daysSince, formatDay } from "@/lib/obras/dates";
import { ObraDocuments } from "@/components/obras/obra-documents";
import { RdoList } from "@/components/obras/rdo-list";
import { RdoNew } from "@/components/obras/rdo-new";
import { OccurrenceList } from "@/components/obras/occurrence-list";
import { ObraTimeline } from "@/components/obras/obra-timeline";
import { OBRA_STATUS_STYLE } from "@/components/obras/status-style";
import { buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { formatBRL } from "@/lib/money";
import { cn } from "@/lib/utils";
import { resolveLocale } from "@/i18n/routing";

export const dynamic = "force-dynamic";

const TABS = ["geral", "rdo", "ocorrencias", "documentos", "linha"] as const;
type Tab = (typeof TABS)[number];

export default async function ObraPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<{ tab?: string; antes?: string }>;
}) {
  const { locale: rawLocale, id } = await params;
  const locale = resolveLocale(rawLocale);
  const ctx = await requireOrgContext(locale);
  // Repeated from the layout on purpose (it does not decide whether this page renders).
  await guardArea(ctx, "obras", locale);
  const t = await getTranslations("obras");
  const sp = await searchParams;
  const tab: Tab = (TABS as readonly string[]).includes(sp.tab ?? "") ? (sp.tab as Tab) : "geral";

  const obra = await getObra(ctx.organizationId, id);
  if (!obra) notFound();
  const isAdmin = hasRole(ctx.role, "ADMIN");
  // The contract value is for OWNER/ADMIN and whoever has the finance screen (spec §4).
  const showValue = isAdmin || canUseScreen(ctx, "finance");
  const documents = tab === "documentos" ? await listObraDocuments(ctx.organizationId, id) : [];
  const rdos = tab === "rdo" ? await listRdos(ctx.organizationId, id) : [];
  const stats = tab === "geral" ? await obraRdoStats(ctx.organizationId, id) : null;
  const occurrences = tab === "ocorrencias" ? await listOccurrences(ctx.organizationId, id) : [];
  const before = sp.antes && !Number.isNaN(Date.parse(sp.antes)) ? new Date(sp.antes) : null;
  const timeline = tab === "linha" ? await listObraTimeline(ctx.organizationId, id, before) : null;
  const openOccurrences = tab === "geral" ? await openOccurrenceCount(ctx.organizationId, id) : 0;
  const open = obra.status !== "DONE" && obra.status !== "ARCHIVED";

  const days = daysSince(obra.startDate);
  const address = [
    [obra.street, obra.number].filter(Boolean).join(", "),
    obra.complement,
    obra.neighborhood,
    [obra.city, obra.uf].filter(Boolean).join("/"),
    obra.zip,
  ]
    .filter(Boolean)
    .join(" · ");
  const general: [string, string | null][] = [
    [t("general.client"), obra.companyName],
    [t("general.contact"), obra.contactName],
    [t("general.technicalLead"), obra.technicalLeadName],
    [t("general.foreman"), obra.foremanName],
    [t("general.art"), obra.artNumber],
    [t("general.address"), address || null],
    [
      t("general.period"),
      obra.startDate || obra.endDate ? `${formatDay(obra.startDate)} – ${formatDay(obra.endDate)}` : null,
    ],
    [t("general.workHours"), obra.workStart || obra.workEnd ? `${obra.workStart ?? "—"} – ${obra.workEnd ?? "—"}` : null],
  ];
  if (showValue) {
    general.push([t("general.contractValue"), obra.contractValue != null ? formatBRL(obra.contractValue) : null]);
  }

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm tabular-nums text-muted-foreground">{obra.code}</p>
          <h1 className="text-2xl font-bold tracking-tight">{obra.name}</h1>
          <span
            className={cn("mt-1 inline-block rounded-full px-2 py-0.5 text-xs font-medium", OBRA_STATUS_STYLE[obra.status])}
          >
            {t(`status.${obra.status}`)}
          </span>
        </div>
        {isAdmin ? (
          <Link href={`/app/obras/${obra.id}/edit`} className={buttonVariants({ variant: "outline" })}>
            <Pencil className="size-4" />
            {t("edit")}
          </Link>
        ) : null}
      </div>

      <nav className="flex gap-1 overflow-x-auto border-b border-border" aria-label={t("tabs.label")}>
        {TABS.map((k) => (
          <Link
            key={k}
            href={k === "geral" ? `/app/obras/${obra.id}` : `/app/obras/${obra.id}?tab=${k}`}
            aria-current={tab === k ? "page" : undefined}
            className={cn(
              "-mb-px shrink-0 whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium max-md:py-3",
              tab === k ? "border-brand text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t(`tabs.${k}`)}
          </Link>
        ))}
      </nav>

      {tab === "geral" ? (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            {(
              [
                [t("general.daysElapsed"), days != null ? String(days) : t("general.notStarted")],
                [t("general.rdoTotal"), String(stats?.total ?? 0)],
                [t("general.rdoAwaiting"), String(stats?.awaiting ?? 0)],
                [
                  t("general.rdoLabor"),
                  stats?.lastLabor != null
                    ? t("general.rdoLaborValue", { last: stats.lastLabor, avg: stats.avgLabor7 ?? 0 })
                    : "—",
                ],
                [t("general.occurrencesOpen"), String(openOccurrences)],
              ] as [string, string][]
            ).map(([label, value]) => (
              <div key={label} className="rounded-xl border border-border bg-card p-4">
                <p className="text-xs text-muted-foreground">{label}</p>
                <p className="text-xl font-semibold tabular-nums">{value}</p>
              </div>
            ))}
          </div>
          {stats?.lastDate ? (
            <p className="text-xs text-muted-foreground">
              {t("general.rdoLast", { day: formatDay(stats.lastDate) })}
            </p>
          ) : null}
          <dl className="grid gap-x-6 gap-y-3 rounded-xl border border-border bg-card p-5 sm:grid-cols-2">
            {general.map(([label, value]) => (
              <div key={label}>
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="text-sm">{value ?? "—"}</dd>
              </div>
            ))}
          </dl>
          {obra.notes ? (
            <div className="rounded-xl border border-border bg-card p-5">
              <p className="mb-1 text-xs text-muted-foreground">{t("general.notes")}</p>
              <p className="whitespace-pre-wrap text-sm">{obra.notes}</p>
            </div>
          ) : null}
        </div>
      ) : tab === "rdo" ? (
        <div className="flex flex-col gap-4">
          <RdoNew obraId={obra.id} today={brasiliaDay()} canCreate={open} />
          <RdoList obraId={obra.id} rows={rdos} />
        </div>
      ) : tab === "ocorrencias" ? (
        <OccurrenceList obraId={obra.id} rows={occurrences} canCreate={open} />
      ) : tab === "linha" ? (
        <ObraTimeline obraId={obra.id} events={timeline?.events ?? []} next={timeline?.next ?? null} />
      ) : (
        <ObraDocuments
          obraId={obra.id}
          documents={documents.map((d) => ({
            id: d.id,
            name: d.name,
            size: d.size,
            createdAt: d.createdAt,
            uploadedByName: d.uploadedByName,
            canDelete: d.uploadedById === ctx.userId || isAdmin,
          }))}
        />
      )}
    </>
  );
}
