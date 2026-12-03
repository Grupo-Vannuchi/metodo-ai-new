import { brasiliaDay, isDay } from "@/lib/obras/dates";

/**
 * The period of the RDO PDF (spec §3, "a medição do mês"): Brasília calendar days, up to 31 of them (a whole month).
 * Pure: check:obras imports it.
 */
export const RDO_PERIOD_MAX_DAYS = 31;
/** With "with photos", the first photos of each RDO (22 RDOs × 20 photos would pass 100 MB in the browser). */
export const RDO_PERIOD_PHOTOS = 4;

const DAY_MS = 86_400_000;

/** Both real days, start not after the end, at most RDO_PERIOD_MAX_DAYS days counting both. Null otherwise. */
export function parseRdoPeriod(
  from: string | null | undefined,
  to: string | null | undefined,
): { from: string; to: string } | null {
  if (!from || !to || !isDay(from) || !isDay(to) || from > to) return null;
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS + 1;
  return days <= RDO_PERIOD_MAX_DAYS ? { from, to } : null;
}

/** The form's default: from day 1 of the Brasília month to today. */
export function defaultRdoPeriod(now: Date = new Date()): { from: string; to: string } {
  const today = brasiliaDay(now);
  return { from: `${today.slice(0, 7)}-01`, to: today };
}
