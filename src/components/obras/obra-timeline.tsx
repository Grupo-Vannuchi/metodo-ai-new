import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import type { TimelineRow } from "@/lib/queries/obra-timeline";

const when = (d: Date) =>
  d.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });

/** The Linha do tempo tab (spec §6): newest first, 30 per page (more on a tie at the cut), "Older" by link. */
export async function ObraTimeline({
  obraId,
  events,
  next,
}: {
  obraId: string;
  events: TimelineRow[];
  next: Date | null;
}) {
  const t = await getTranslations("obras.timeline");
  const k = await getTranslations("obras.occurrences.kind");
  if (events.length === 0) return <p className="text-sm text-muted-foreground">{t("empty")}</p>;
  return (
    <div className="flex flex-col gap-3">
      <ol className="flex flex-col gap-3 border-l border-border pl-4">
        {events.map((e, i) => {
          const name = e.userName ?? t("someone");
          const text =
            e.kind === "obra_created"
              ? t("obra_created", { name })
              : e.kind === "rdo_opened"
                ? t("rdo_opened", { name, number: e.number })
                : e.kind === "rdo_move"
                  ? t(`rdo_${e.move}`, { name, number: e.number })
                  : e.kind === "document"
                    ? t("document", { name, file: e.name })
                    : t(e.kind, { name, kind: k(e.occurrenceKind) });
          const href =
            e.kind === "rdo_opened" || e.kind === "rdo_move"
              ? `/app/obras/${obraId}/rdo/${e.rdoId}`
              : e.kind === "occurrence_created" || e.kind === "occurrence_resolved"
                ? `/app/obras/${obraId}/occurrences/${e.occurrenceId}`
                : e.kind === "document"
                  ? `/app/obras/${obraId}?tab=documentos`
                  : null;
          return (
            <li key={`${e.kind}-${e.at.toISOString()}-${i}`} className="flex flex-col">
              <span className="text-xs tabular-nums text-muted-foreground">{when(e.at)}</span>
              {href ? (
                <Link href={href} className="text-sm hover:underline">
                  {text}
                </Link>
              ) : (
                <span className="text-sm">{text}</span>
              )}
              {e.kind === "rdo_move" && e.note ? (
                <span className="text-xs text-muted-foreground">{t("reason", { note: e.note })}</span>
              ) : null}
            </li>
          );
        })}
      </ol>
      {next ? (
        <Link
          href={`/app/obras/${obraId}?tab=linha&antes=${encodeURIComponent(next.toISOString())}`}
          className="w-fit text-sm text-brand hover:underline"
        >
          {t("older")}
        </Link>
      ) : null}
    </div>
  );
}
