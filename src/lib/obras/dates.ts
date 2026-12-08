/**
 * Calendar dates of the Obras module, always in America/Sao_Paulo: the server runs in UTC, so after 21:00 in
 * Brasília its "today" is already tomorrow. A date-only column (`@db.Date`) holds UTC midnight of the Brasília day
 * (`new Date("AAAA-MM-DDT00:00:00Z")`) and is shown with timeZone "UTC", so it never moves a day.
 * Pure (no server-only): check:obras imports it.
 */
export const OBRA_TZ = "America/Sao_Paulo";

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

/** "AAAA-MM-DD" of `now` in Brasília. */
export function brasiliaDay(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: OBRA_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** The year of `now` in Brasília (2026): the opportunity code uses it (src/lib/crm/opportunity-code.ts). */
export function brasiliaYear(now: Date = new Date()): number {
  return Number(brasiliaDay(now).slice(0, 4));
}

/** Two-digit year of `now` in Brasília ("26"), for the obra code. */
export function brasiliaYear2(now: Date = new Date()): string {
  return String(brasiliaYear(now)).slice(-2);
}

/** True only for a real calendar day "AAAA-MM-DD" (2026-02-29 is false). */
export function isDay(s: string): boolean {
  if (!DAY_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** The value stored in a `@db.Date` column for day "AAAA-MM-DD": UTC midnight of that day. */
export function dayToDate(s: string): Date {
  if (!isDay(s)) throw new Error(`invalid day: ${s}`);
  return new Date(`${s}T00:00:00Z`);
}

/** "AAAA-MM-DD" back from a `@db.Date` value. */
export function dateToDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** "DD/MM/AAAA" of a `@db.Date` value, read in UTC so it never shifts a day. */
export function formatDay(d: Date | string | null | undefined): string {
  if (!d) return "—";
  return new Date(d).toLocaleDateString("pt-BR", { timeZone: "UTC" });
}

/** Whole days from `start` (a `@db.Date` value) to today in Brasília; null without a start or before it. */
export function daysSince(start: Date | null, now: Date = new Date()): number | null {
  if (!start) return null;
  const diff = Math.floor((dayToDate(brasiliaDay(now)).getTime() - start.getTime()) / DAY_MS);
  return diff < 0 ? null : diff;
}

/** True when day "AAAA-MM-DD" is after today in Brasília (an RDO never has a future date). */
export function isFutureDay(day: string, now: Date = new Date()): boolean {
  return day > brasiliaDay(now);
}

/** The instant the current Brasília month began: 00:00 of day 1 in Brasília = 03:00 UTC (no DST since 2019). */
export function brasiliaMonthStart(now: Date = new Date()): Date {
  return new Date(`${brasiliaDay(now).slice(0, 7)}-01T03:00:00Z`);
}

/** The instant Brasília day "AAAA-MM-DD" begins: 00:00 in Brasília = 03:00 UTC (no DST since 2019). */
export function brasiliaDayStart(day: string): Date {
  if (!isDay(day)) throw new Error(`invalid day: ${day}`);
  return new Date(`${day}T03:00:00Z`);
}

/**
 * The Brasília day a payment counts on (spec etapa 2 §3). `settledAt` holds two things: the entry form's date input
 * saves UTC midnight of the chosen day (that day), while "mark as paid" and the payroll save an instant (its Brasília
 * day). An instant exactly at UTC midnight (21:00:00.000 in Brasília) reads as the next day: accepted.
 */
export function paymentDay(at: Date): string {
  const iso = at.toISOString();
  return iso.endsWith("T00:00:00.000Z") ? iso.slice(0, 10) : brasiliaDay(at);
}
