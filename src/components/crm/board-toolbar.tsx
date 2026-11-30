"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { LayoutGrid, List, Search, SlidersHorizontal, X } from "lucide-react";
import { useRouter } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { DateRangePicker } from "@/components/crm/date-range-picker";
import type { BoardStatusFilter } from "@/lib/queries/crm";

type PipelineOpt = { id: string; name: string };
type Owner = "all" | "me";
type View = "kanban" | "list";

const STATUSES: BoardStatusFilter[] = ["ACTIVE", "OPEN", "ON_HOLD", "WON", "LOST", "CANCELED", "DECLINED"];

export type BoardToolbarState = {
  pipelineId: string;
  owner: Owner;
  status: BoardStatusFilter;
  /** Date range (YYYY-MM-DD), empty when no range is set. */
  from: string;
  to: string;
  view: View;
  search: string;
};

const selectClass = cn(
  "h-9 rounded-lg border border-border bg-card px-2.5 text-sm max-md:h-11",
  "focus-visible:border-brand focus-visible:outline-none",
);

/**
 * The funnel board controls: funnel dropdown, situation + period filters, an
 * owner toggle (all/mine) and a Kanban/List view toggle. Every control keeps the
 * other params intact when it navigates. Also remembers the open funnel (cookie)
 * so returning to the board restores it instead of the first one.
 *
 * On a phone only the search, a "Filtros" button and the view toggle show; the
 * filters (and `extra`, the saved views) open below it. From `md` up the panel is
 * `display: contents`, so its controls sit inline in the same order as always.
 */
export function BoardToolbar({
  pipelines,
  current,
  extra,
}: {
  pipelines: PipelineOpt[];
  current: BoardToolbarState;
  /** Rendered last, right-aligned on desktop and inside the filters panel on a phone. */
  extra?: ReactNode;
}) {
  const t = useTranslations("crm.board");
  const router = useRouter();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const panelId = useId();
  const activeFilters =
    (current.status !== "ACTIVE" ? 1 : 0) + (current.from || current.to ? 1 : 0) + (current.owner === "me" ? 1 : 0);

  // Local search box (debounced). Kept in sync when the URL search changes from
  // elsewhere (e.g. a saved view) via the render-phase derive below.
  const [value, setValue] = useState(current.search);
  const [prevSearch, setPrevSearch] = useState(current.search);
  if (prevSearch !== current.search) {
    setPrevSearch(current.search);
    setValue(current.search);
  }
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Remember the funnel that's open so `/app/crm` (no param) reopens it.
  useEffect(() => {
    if (current.pipelineId) {
      document.cookie = `crm_pipeline=${current.pipelineId}; path=/; max-age=31536000; samesite=lax`;
    }
  }, [current.pipelineId]);

  function href(overrides: Partial<BoardToolbarState>): string {
    const next = { ...current, ...overrides };
    const p = new URLSearchParams();
    if (next.pipelineId) p.set("pipeline", next.pipelineId);
    if (next.owner === "me") p.set("owner", "me");
    if (next.status !== "ACTIVE") p.set("status", next.status);
    if (next.from) p.set("from", next.from);
    if (next.to) p.set("to", next.to);
    if (next.view !== "kanban") p.set("view", next.view);
    if (next.search.trim()) p.set("q", next.search.trim());
    const qs = p.toString();
    return qs ? `/app/crm?${qs}` : "/app/crm";
  }

  function onSearch(v: string) {
    setValue(v);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => router.push(href({ search: v })), 350);
  }

  function submitSearch(e: React.FormEvent) {
    e.preventDefault();
    clearTimeout(timer.current);
    router.push(href({ search: value }));
  }

  return (
    <div className="flex w-full flex-wrap items-center gap-2">
      <form onSubmit={submitSearch} className="relative max-md:min-w-0 max-md:flex-1">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <input
          value={value}
          onChange={(e) => onSearch(e.target.value)}
          placeholder={t("searchPlaceholder")}
          aria-label={t("searchPlaceholder")}
          className={cn(
            "h-9 w-48 rounded-lg border border-border bg-card pl-8 pr-8 text-sm max-md:h-11 max-md:w-full max-md:pr-11",
            "focus-visible:border-brand focus-visible:outline-none",
          )}
        />
        {value ? (
          <button
            type="button"
            onClick={() => onSearch("")}
            aria-label={t("searchClear")}
            className="absolute right-1.5 top-1/2 inline-flex -translate-y-1/2 items-center justify-center rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground max-md:right-0 max-md:size-11"
          >
            <X className="size-3.5" />
          </button>
        ) : null}
      </form>

      {/* Phone only: shows/hides the filters panel; the badge counts the active ones. */}
      <button
        type="button"
        onClick={() => setFiltersOpen((o) => !o)}
        aria-expanded={filtersOpen}
        aria-controls={panelId}
        className={cn(
          "inline-flex h-11 shrink-0 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-sm md:hidden",
          filtersOpen ? "text-foreground" : "text-muted-foreground",
        )}
      >
        <SlidersHorizontal className="size-4" />
        {t("filtersToggle")}
        {activeFilters > 0 ? (
          <span className="rounded-full bg-brand px-1.5 text-xs font-semibold text-brand-foreground">
            {activeFilters}
            <span className="sr-only"> {t("filtersActive", { count: activeFilters })}</span>
          </span>
        ) : null}
      </button>

      {/* DOM order = desktop visual order (search, filters, view, saved views), so
          Tab follows what's on screen. On a phone, `order` (max-md only) keeps the
          view toggle on the first row and drops the panel and saved views below;
          with the panel open, focus goes from "Filtros" into it (a disclosure). */}
      <div
        id={panelId}
        className={cn(
          "flex flex-wrap items-center gap-2 max-md:relative max-md:order-last max-md:w-full md:contents",
          !filtersOpen && "max-md:hidden",
        )}
      >
      {pipelines.length > 1 ? (
        <select
          aria-label={t("pipelineLabel")}
          value={current.pipelineId}
          onChange={(e) => router.push(href({ pipelineId: e.target.value }))}
          className={cn(selectClass, "max-w-56 font-medium")}
        >
          {pipelines.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      ) : null}

      <select
        aria-label={t("statusLabel")}
        value={current.status}
        onChange={(e) => router.push(href({ status: e.target.value as BoardStatusFilter }))}
        className={selectClass}
      >
        {STATUSES.map((s) => (
          <option key={s} value={s}>
            {t(`filters.status.${s}`)}
          </option>
        ))}
      </select>

      <DateRangePicker
        from={current.from}
        to={current.to}
        onApply={(f, tt) => router.push(href({ from: f ?? "", to: tt ?? "" }))}
      />

      {/* Owner: all / mine */}
      <div className="flex items-center rounded-lg border border-border p-0.5">
        <button
          type="button"
          aria-pressed={current.owner === "all"}
          onClick={() => router.push(href({ owner: "all" }))}
          className={cn(
            "rounded-md px-3 py-1 text-sm transition-colors max-md:py-3",
            current.owner === "all" ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {t("allDeals")}
        </button>
        <button
          type="button"
          aria-pressed={current.owner === "me"}
          onClick={() => router.push(href({ owner: "me" }))}
          className={cn(
            "rounded-md px-3 py-1 text-sm transition-colors max-md:py-3",
            current.owner === "me" ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {t("myDeals")}
        </button>
      </div>

      </div>

      {/* View: kanban / list */}
      <div className="flex shrink-0 items-center rounded-lg border border-border p-0.5">
        <button
          type="button"
          aria-label={t("viewKanban")}
          title={t("viewKanban")}
          aria-pressed={current.view === "kanban"}
          onClick={() => router.push(href({ view: "kanban" }))}
          className={cn(
            "rounded-md px-2 py-1 transition-colors max-md:px-3.5 max-md:py-3.5",
            current.view === "kanban" ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
          )}
        >
          <LayoutGrid className="size-4" />
        </button>
        <button
          type="button"
          aria-label={t("viewList")}
          title={t("viewList")}
          aria-pressed={current.view === "list"}
          onClick={() => router.push(href({ view: "list" }))}
          className={cn(
            "rounded-md px-2 py-1 transition-colors max-md:px-3.5 max-md:py-3.5",
            current.view === "list" ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
          )}
        >
          <List className="size-4" />
        </button>
      </div>

      {/* Right-aligned on desktop; on a phone part of the filters, shown with the panel. */}
      {extra ? (
        <div className={cn("md:ml-auto max-md:relative max-md:order-last max-md:w-full", !filtersOpen && "max-md:hidden")}>
          {extra}
        </div>
      ) : null}
    </div>
  );
}
