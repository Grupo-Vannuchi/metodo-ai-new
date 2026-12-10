/**
 * The closed list (/app/crm/closed) pieces with no database: the page size, the page of the URL and the list's address.
 * Pure: the closed page, the dashboard's won card and check:painel import it.
 */
import type { DashboardPeriod } from "@/lib/dashboard-range";

export const CLOSED_PAGE_SIZE = 50;

/** `?page=` as a page number: a whole number from 1, up to 6 digits. Anything else (text, 0, negative, fraction,
 * repeated) is page 1, so an edited URL never throws. */
export function parsePage(raw: string | string[] | undefined): number {
  return typeof raw === "string" && /^[1-9]\d{0,5}$/.test(raw) ? Number(raw) : 1;
}

/**
 * The closed list's address with the filters that stay: the status, the period (`period=`, or `from`/`to` for a custom
 * one; "Tudo" is this screen's default and is left out) and the funnel. The page goes only past page 1: a new status or
 * a cleared filter starts at page 1.
 */
export function closedListHref(f: {
  status: string;
  period?: DashboardPeriod | null;
  pipelineId?: string | null;
  page?: number;
}): string {
  const params = new URLSearchParams({ status: f.status });
  const p = f.period;
  if (p?.kind === "CUSTOM") {
    params.set("from", p.from);
    params.set("to", p.to);
  } else if (p && p.kind !== "ALL") {
    params.set("period", p.kind);
  }
  if (f.pipelineId) params.set("pipeline", f.pipelineId);
  if (f.page && f.page > 1) params.set("page", String(f.page));
  return `/app/crm/closed?${params.toString()}`;
}
