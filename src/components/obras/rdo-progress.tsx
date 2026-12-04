"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { cn } from "@/lib/utils";
import { RDO_PROGRESS_MAX_LINES, type ProgressLabel, type RdoActivityOption } from "@/lib/obras/progress";
import type { RdoProgressRow } from "@/lib/validations/rdo";

const selectClass =
  "h-10 w-full rounded-lg border border-border bg-card px-3 text-sm focus-visible:border-brand focus-visible:outline-none disabled:opacity-70 max-md:h-11";

/** Compared without case or accents. */
const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/**
 * "Avanço das atividades" in the RDO editor (spec etapa 2 §2): one activity (never a group) and its accumulated % per
 * line, up to 50, each activity once. Next to each line, the official % before this RDO's day; less is allowed, with a
 * warning. A line whose activity is not offered any more (it became a group, was deleted, or is another obra's: an old
 * copy on this device) shows as unavailable, and so does `badLine` (1 = the first), the one the server refused. Never
 * a value in R$.
 */
export function RdoProgress({
  lines,
  options,
  labels,
  editable,
  badLine,
  onChange,
}: {
  lines: RdoProgressRow[];
  options: RdoActivityOption[];
  /** Code and name of the saved lines: a read-only RDO, or an activity no longer offered. */
  labels: ProgressLabel[];
  editable: boolean;
  badLine: number | null;
  onChange: (lines: RdoProgressRow[]) => void;
}) {
  const t = useTranslations("obras.rdo");
  const [query, setQuery] = useState("");
  const byId = new Map(options.map((o) => [o.id, o]));
  const saved = new Map(labels.map((l) => [l.activityId, l]));
  const chosen = new Set(lines.map((l) => l.activityId));
  const q = fold(query.trim());
  const free = options.filter((o) => !chosen.has(o.id) && (!q || fold(`${o.code} ${o.name}`).includes(q)));
  const suggested = free.filter((o) => o.suggested);
  const others = free.filter((o) => !o.suggested);
  const full = lines.length >= RDO_PROGRESS_MAX_LINES;

  function add(id: string) {
    const o = byId.get(id);
    if (!o || chosen.has(id) || full) return;
    onChange([...lines, { activityId: id, percent: o.previous }]);
    setQuery("");
  }

  const option = (o: RdoActivityOption) => (
    <option key={o.id} value={o.id}>
      {`${o.code} ${o.name}`}
    </option>
  );

  return (
    <fieldset className="rounded-xl border border-border bg-card p-4" disabled={!editable}>
      <legend className="px-1 text-sm font-medium">{t("section.progress")}</legend>
      <p className="mb-3 mt-1 text-xs text-muted-foreground">{t("progress.hint")}</p>
      <div className="flex flex-col gap-3">
        {lines.length === 0 ? <p className="text-sm text-muted-foreground">{t("progress.empty")}</p> : null}
        {lines.map((l, i) => {
          const o = byId.get(l.activityId);
          const label = o ?? saved.get(l.activityId);
          const bad = badLine === i + 1 || (editable && !o);
          const lower = o !== undefined && l.percent < o.previous;
          return (
            <div
              key={l.activityId}
              className={cn(
                "grid gap-2 rounded-lg border p-3 sm:grid-cols-[1fr_6rem_auto] sm:items-center",
                bad ? "border-red-500" : "border-border",
              )}
            >
              <div className="min-w-0">
                <p className="break-words text-sm">
                  <span className="tabular-nums text-muted-foreground">{label?.code ?? "—"}</span> {label?.name ?? "—"}
                </p>
                {o ? <p className="text-xs text-muted-foreground">{t("progress.previous", { n: o.previous })}</p> : null}
                {lower ? <p className="text-xs text-amber-600">{t("progress.lower")}</p> : null}
                {bad ? <p className="text-xs text-red-500">{t("progress.unavailable")}</p> : null}
              </div>
              <Input
                aria-label={`${t("progress.percent")} · ${label?.code ?? ""}`}
                type="number"
                inputMode="numeric"
                min={0}
                max={100}
                step={1}
                value={l.percent}
                onChange={(e) =>
                  onChange(
                    lines.map((x, j) =>
                      j === i ? { ...x, percent: Math.min(100, Math.max(0, Math.round(Number(e.target.value) || 0))) } : x,
                    ),
                  )
                }
              />
              {editable ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={t("remove")}
                  onClick={() => onChange(lines.filter((_, j) => j !== i))}
                >
                  <Trash2 className="size-4" />
                </Button>
              ) : null}
            </div>
          );
        })}
        {editable && full ? (
          <p className="text-xs text-muted-foreground">{t("progress.max", { max: RDO_PROGRESS_MAX_LINES })}</p>
        ) : null}
        {editable && !full ? (
          <div className="grid gap-2 sm:grid-cols-2">
            <Input
              aria-label={t("progress.search")}
              placeholder={t("progress.search")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <select aria-label={t("progress.add")} className={selectClass} value="" onChange={(e) => add(e.target.value)}>
              <option value="">{t("progress.choose")}</option>
              {suggested.length > 0 ? <optgroup label={t("progress.suggested")}>{suggested.map(option)}</optgroup> : null}
              {others.length > 0 ? <optgroup label={t("progress.others")}>{others.map(option)}</optgroup> : null}
            </select>
          </div>
        ) : null}
      </div>
    </fieldset>
  );
}
