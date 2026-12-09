/**
 * The dashboard's period (spec 2026-12-09-painel-periodo-ganhas, §1): the fixed buttons (Mês, 30 dias, Ano, Tudo) or a
 * custom interval of Brasília days from the calendar. Pure (no server-only): the period buttons, the Copiloto and
 * check:painel import it. The closed-deals screen (/app/crm/closed) resolves the same URL, with "ALL" as its default.
 * Named "range" so it is not mistaken for the buttons' component (components/dashboard/dashboard-period.tsx).
 */
import { brasiliaDayInterval, brasiliaMonthStart, brasiliaYearStart } from "@/lib/obras/dates";

export const DASHBOARD_PRESETS = ["MONTH", "30D", "YEAR", "ALL"] as const;
export type DashboardPreset = (typeof DASHBOARD_PRESETS)[number];

/** An instant interval: `gte` inclusive, `lt` exclusive; a side left out is open ({} = all time). */
export type PeriodRange = { gte?: Date; lt?: Date };

export type DashboardPeriod =
  | { kind: DashboardPreset; from: null; to: null; range: PeriodRange }
  | { kind: "CUSTOM"; from: string; to: string; range: PeriodRange };

const DAY_MS = 86_400_000;

export function isDashboardPreset(v: unknown): v is DashboardPreset {
  return typeof v === "string" && (DASHBOARD_PRESETS as readonly string[]).includes(v);
}

/**
 * A fixed button as an interval up to now. The month and the year are Brasília's: the server runs in UTC, and from
 * 21:00 on the last day it would already count the next month. 30 days are rolling (now − 30 × 24 h).
 */
export function presetRange(preset: DashboardPreset, now: Date = new Date()): PeriodRange {
  if (preset === "30D") return { gte: new Date(now.getTime() - 30 * DAY_MS) };
  if (preset === "MONTH") return { gte: brasiliaMonthStart(now) };
  if (preset === "YEAR") return { gte: brasiliaYearStart(now) };
  return {};
}

type Param = string | string[] | undefined;

/**
 * The period of the URL. With `from` or `to` present, the custom interval decides and `period` is ignored: a valid pair
 * (brasiliaDayInterval) is the interval, anything else falls back to the screen's default. Without them, `period`
 * decides, and an unknown one falls back too. Never throws.
 */
export function resolveDashboardPeriod(
  sp: { period?: Param; from?: Param; to?: Param },
  fallback: DashboardPreset,
  now: Date = new Date(),
): DashboardPeriod {
  const preset = (p: DashboardPreset): DashboardPeriod => ({ kind: p, from: null, to: null, range: presetRange(p, now) });
  if (sp.from !== undefined || sp.to !== undefined) {
    const from = typeof sp.from === "string" ? sp.from : null;
    const to = typeof sp.to === "string" ? sp.to : null;
    const interval = brasiliaDayInterval(from, to);
    return interval && from && to ? { kind: "CUSTOM", from, to, range: interval } : preset(fallback);
  }
  return preset(isDashboardPreset(sp.period) ? sp.period : fallback);
}

/** The `where` of a timestamp column (createdAt) for the interval, or undefined when both sides are open. */
export function instantFilter(range: PeriodRange): { gte?: Date; lt?: Date } | undefined {
  if (!range.gte && !range.lt) return undefined;
  return { ...(range.gte ? { gte: range.gte } : {}), ...(range.lt ? { lt: range.lt } : {}) };
}
