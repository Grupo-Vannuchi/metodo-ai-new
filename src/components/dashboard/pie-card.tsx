"use client";

import { useCallback, useEffect, useState } from "react";
import { ChartPie } from "lucide-react";
import { useTranslations } from "next-intl";
import { formatBRL } from "@/lib/money";
import { PieChart } from "@/components/dashboard/pie-chart";
import { useRealtime } from "@/components/app/realtime-provider";

type RawSlice = { key: string; value: number; slot: number | null };
type Loaded = { model: string; slices: RawSlice[] };

/**
 * The chart's categorical palette, light and dark (validated: lightness band, chroma, CVD separation, contrast). The
 * server gives each slice its slot (finalizePie): the color follows the entity, never its rank. Literal class names so
 * Tailwind generates them. "Outros" (slot null) is gray.
 */
const SLOTS = [
  { stroke: "stroke-[#257de0] dark:stroke-[#338ced]", dot: "bg-[#257de0] dark:bg-[#338ced]" },
  { stroke: "stroke-[#f47230] dark:stroke-[#e76624]", dot: "bg-[#f47230] dark:bg-[#e76624]" },
  { stroke: "stroke-[#00b894] dark:stroke-[#00a888]", dot: "bg-[#00b894] dark:bg-[#00a888]" },
  { stroke: "stroke-[#f2a600] dark:stroke-[#d28e05]", dot: "bg-[#f2a600] dark:bg-[#d28e05]" },
  { stroke: "stroke-[#ee7fac] dark:stroke-[#e24d8b]", dot: "bg-[#ee7fac] dark:bg-[#e24d8b]" },
  { stroke: "stroke-[#008a17] dark:stroke-[#0aac23]", dot: "bg-[#008a17] dark:bg-[#0aac23]" },
  { stroke: "stroke-[#6a4ce2] dark:stroke-[#9887ef]", dot: "bg-[#6a4ce2] dark:bg-[#9887ef]" },
];
const OTHER = { stroke: "stroke-[#9c9c9c] dark:stroke-[#666666]", dot: "bg-[#9c9c9c] dark:bg-[#666666]" };
const SOURCE_KEY: Record<string, string> = { manual: "manual", "extractor:google": "prospecting", import: "import" };
const CURRENCY_MODELS = new Set(["value_by_stage", "finance_by_type"]);

const pieUrl = (model: string, funnel: string) =>
  `/api/dashboard/pie?model=${encodeURIComponent(model)}&funnel=${encodeURIComponent(funnel)}`;

/** `funnel` is the dashboard's funnel (an id or "all"), resolved again by the route among this company's funnels. */
export function PieCard({ models, defaultModel, funnel }: { models: string[]; defaultModel: string; funnel: string }) {
  const t = useTranslations("app.dashboard.pie");
  const [model, setModel] = useState(defaultModel);
  // Keep the loaded slices tied to the model they came from, so labels are never
  // resolved with the wrong (stale) model while a new selection is fetching.
  const [loaded, setLoaded] = useState<Loaded>({ model: defaultModel, slices: [] });
  const [loading, setLoading] = useState(true);

  // Reload when the selected model or the dashboard's funnel changes.
  useEffect(() => {
    let active = true;
    void (async () => {
      if (active) setLoading(true);
      try {
        const r = await fetch(pieUrl(model, funnel), { cache: "no-store" });
        if (active && r.ok) setLoaded({ model, slices: await r.json() });
      } catch {
        /* ignore */
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [model, funnel]);

  // Keep the chart fresh as the underlying data changes (no loading flicker).
  const refetch = useCallback(() => {
    fetch(pieUrl(model, funnel), { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setLoaded({ model, slices: d }))
      .catch(() => {});
  }, [model, funnel]);
  useRealtime("crm", refetch);
  useRealtime("tasks", refetch);

  // Everything below renders the *loaded* model, not the pending selection.
  const activeModel = loaded.model;
  const isCurrency = CURRENCY_MODELS.has(activeModel);
  const fmt = (n: number) => (isCurrency ? formatBRL(n) : String(n));
  // Compact form for the donut centre so large currency totals don't overflow.
  const fmtCompact = (n: number) =>
    new Intl.NumberFormat("pt-BR", {
      ...(isCurrency ? { style: "currency" as const, currency: "BRL" } : {}),
      notation: "compact",
      maximumFractionDigits: 1,
    }).format(n);

  // Resolve a message but fall back to the raw key if it is missing — guards
  // against unexpected enum values (and any transient model/data mismatch).
  const tr = (key: string, fallback: string) => (t.has(key) ? t(key) : fallback);

  function labelFor(key: string): string {
    if (key === "__none__") return t("none");
    if (key === "__other__") return t("other");
    switch (activeModel) {
      case "opps_by_status":
        return tr(`status.${key}`, key);
      case "tasks_by_priority":
        return tr(`priority.${key}`, key);
      case "finance_by_type":
        return tr(`finance.${key}`, key);
      case "contacts_by_source": {
        const k = SOURCE_KEY[key];
        return k ? tr(`source.${k}`, key) : key;
      }
      default:
        return key;
    }
  }

  const data = loaded.slices.map((s) => {
    const c = s.slot === null ? OTHER : (SLOTS[s.slot] ?? OTHER);
    return { label: labelFor(s.key), value: s.value, className: c.stroke, dot: c.dot };
  });
  const total = data.reduce((a, d) => a + d.value, 0);

  return (
    <section className="glass rounded-xl border border-border p-5 shadow-sm">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <ChartPie className="size-4 text-brand" />
          {t("title")}
        </h2>
        <select
          aria-label={t("title")}
          value={model}
          onChange={(e) => setModel(e.target.value)}
          className="h-9 max-w-52 rounded-lg border border-border bg-card px-2.5 text-sm focus-visible:border-brand focus-visible:outline-none max-md:max-w-full"
        >
          {models.map((m) => (
            <option key={m} value={m}>
              {t(`model.${m}`)}
            </option>
          ))}
        </select>
      </div>

      {loading && data.length === 0 ? (
        <p className="py-12 text-center text-sm text-muted-foreground">…</p>
      ) : data.length === 0 ? (
        <p className="py-12 text-center text-sm text-muted-foreground">{t("empty")}</p>
      ) : (
        <div className="flex flex-col items-center gap-6 sm:flex-row sm:items-center">
          <div className="relative shrink-0">
            <PieChart data={data} />
            <div className="absolute inset-0 flex flex-col items-center justify-center px-4 text-center">
              <span className="max-w-full truncate text-base font-bold tabular-nums" title={fmt(total)}>
                {fmtCompact(total)}
              </span>
              <span className="text-[11px] text-muted-foreground">{t("total")}</span>
            </div>
          </div>
          <ul className="flex w-full flex-1 flex-col gap-2">
            {data.map((d, i) => (
              <li key={`${d.label}-${i}`} className="flex items-center gap-2 text-sm">
                <span className={`size-2.5 shrink-0 rounded-full ${d.dot}`} />
                <span className="min-w-0 flex-1 truncate">{d.label}</span>
                <span className="shrink-0 tabular-nums font-medium">{fmt(d.value)}</span>
                <span className="w-10 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                  {total > 0 ? Math.round((d.value / total) * 100) : 0}%
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
