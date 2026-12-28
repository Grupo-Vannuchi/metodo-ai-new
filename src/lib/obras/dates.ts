/**
 * Calendar dates in Brasília (America/Sao_Paulo), shared by Obras, Suprimentos, the CRM (the opportunity code, the
 * Painel, the goals and the period of the board and the proposals), the Financeiro months and the monthly quotas
 * (dispatches, prospecting, e-mail): the server runs in UTC, so after 21:00 in Brasília its "today" is already tomorrow.
 * A date-only column (`@db.Date`) holds UTC midnight of the Brasília day (`new Date("AAAA-MM-DDT00:00:00Z")`) and is
 * shown with timeZone "UTC", so it never moves a day.
 * Pure (no server-only): check:obras imports it.
 */
export const OBRA_TZ = "America/Sao_Paulo";

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DAY_MS = 86_400_000;

/**
 * Midnight in Brasília, in UTC. Brasília is a fixed UTC−3: no daylight saving since 2019; if it comes back, this is the
 * only place to change.
 */
const BRASILIA_MIDNIGHT_UTC = "T03:00:00Z";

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

/** The month of `now` in Brasília ("AAAA-MM"): the Painel and the goals count by it. */
export function brasiliaMonth(now: Date = new Date()): string {
  return brasiliaDay(now).slice(0, 7);
}

/** True only for a real month "AAAA-MM" (2026-13 and 2026-00 are false). */
export function isMonth(s: string): boolean {
  return MONTH_RE.test(s);
}

/** Month "AAAA-MM" moved by `n` months (negative goes back), across years. */
export function shiftMonth(month: string, n: number): string {
  if (!isMonth(month)) throw new Error(`invalid month: ${month}`);
  const total = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + n;
  const year = Math.floor(total / 12);
  return `${String(year).padStart(4, "0")}-${String(total - year * 12 + 1).padStart(2, "0")}`;
}

/** The instant month "AAAA-MM" begins in Brasília: 00:00 of day 1 = 03:00 UTC. */
export function monthStartInstant(month: string): Date {
  if (!isMonth(month)) throw new Error(`invalid month: ${month}`);
  return new Date(`${month}-01${BRASILIA_MIDNIGHT_UTC}`);
}

/** The instant the current Brasília year began: 00:00 of 01/01 in Brasília. */
export function brasiliaYearStart(now: Date = new Date()): Date {
  return monthStartInstant(`${brasiliaYear(now)}-01`);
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

const toMs = (day: string) => Date.parse(`${day}T00:00:00Z`);
const fromMs = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Day "AAAA-MM-DD" moved by `n` days (negative goes back), in UTC: no time zone shifts it. */
export function addDays(day: string, n: number): string {
  return fromMs(toMs(day) + n * DAY_MS);
}

/** First and last day of the month of `day`. */
export function monthOf(day: string): { first: string; last: string } {
  const first = `${day.slice(0, 7)}-01`;
  const d = new Date(toMs(first));
  return { first, last: fromMs(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)) };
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

/** The instant the current Brasília month began: 00:00 of day 1 in Brasília = 03:00 UTC. */
export function brasiliaMonthStart(now: Date = new Date()): Date {
  return monthStartInstant(brasiliaMonth(now));
}

/** The instant Brasília day "AAAA-MM-DD" begins: 00:00 in Brasília = 03:00 UTC. */
export function brasiliaDayStart(day: string): Date {
  if (!isDay(day)) throw new Error(`invalid day: ${day}`);
  return new Date(`${day}${BRASILIA_MIDNIGHT_UTC}`);
}

/**
 * The instant Brasília day "AAAA-MM-DD" ends, exclusive: 00:00 in Brasília of the next day. The one definition of a
 * day's end: brasiliaDayInterval uses it as `lt`, and brasiliaDayRange as `lte` (minus 1 ms).
 */
export function brasiliaDayEnd(day: string): Date {
  return new Date(brasiliaDayStart(day).getTime() + DAY_MS);
}

/**
 * Brasília days "AAAA-MM-DD" as an instant interval `{ gte, lt }`, for a timestamp column: from 00:00 of `from` to
 * 00:00 of the day after `to` (exclusive), so the whole `to` day counts. Null unless both sides are real days
 * ("2026-02-31" is not) and from <= to: the caller falls back to its default, an edited URL never throws.
 */
export function brasiliaDayInterval(from?: string | null, to?: string | null): { gte: Date; lt: Date } | null {
  if (!from || !to || !isDay(from) || !isDay(to) || from > to) return null;
  return { gte: brasiliaDayStart(from), lt: brasiliaDayEnd(to) };
}

/**
 * Month "AAAA-MM" of a date-only value (UTC midnight of the day, like `dayToDate`, and like the Financeiro stores
 * `dueDate`): from day 1 (inclusive) to day 1 of the next month (exclusive). Never depends on the machine's time zone.
 */
export function monthDayBounds(month: string): { start: Date; end: Date } {
  if (!isMonth(month)) throw new Error(`invalid month: ${month}`);
  return { start: dayToDate(`${month}-01`), end: dayToDate(`${shiftMonth(month, 1)}-01`) };
}

/**
 * A range of Brasília days "AAAA-MM-DD" as instants, for a timestamp column such as `createdAt`: from 00:00 of `from` to
 * the last millisecond of `to`. A side that isn't a real day is left open (an edited URL never throws). One side may be
 * open (the board's filter); for a closed interval `{ gte, lt }` use brasiliaDayInterval.
 */
export function brasiliaDayRange(from?: string | null, to?: string | null): { gte?: Date; lte?: Date } {
  const range: { gte?: Date; lte?: Date } = {};
  if (from && isDay(from)) range.gte = brasiliaDayStart(from);
  if (to && isDay(to)) range.lte = new Date(brasiliaDayEnd(to).getTime() - 1);
  return range;
}

/** The period filter of the CRM board and the proposals list ("ALL" = no filter). */
export type ListPeriod = "ALL" | "TODAY" | "7D" | "30D" | "MONTH" | "YEAR";

/**
 * Where a list's period filter starts (null = no lower bound). Today, this month and this year are Brasília's; 7 and 30
 * days count back from now.
 */
export function periodStart(period: ListPeriod | undefined, now: Date = new Date()): Date | null {
  switch (period) {
    case "TODAY":
      return brasiliaDayStart(brasiliaDay(now));
    case "7D":
      return new Date(now.getTime() - 7 * DAY_MS);
    case "30D":
      return new Date(now.getTime() - 30 * DAY_MS);
    case "MONTH":
      return brasiliaMonthStart(now);
    case "YEAR":
      return brasiliaYearStart(now);
    default:
      return null;
  }
}

/**
 * The calendar day of a stored date, "AAAA-MM-DD". A date column holds one of two things: a form's date input saves
 * UTC midnight of the chosen day (that day), while "now" saves an instant (its Brasília day). Some columns hold both
 * (settledAt, a maintenance's performedAt, an equipment's returnedAt). An instant exactly at UTC midnight
 * (21:00:00.000 in Brasília) reads as the next day: accepted.
 */
export function calendarDay(at: Date | string): string {
  const d = new Date(at);
  const iso = d.toISOString();
  return iso.endsWith("T00:00:00.000Z") ? iso.slice(0, 10) : brasiliaDay(d);
}

/**
 * The Brasília day a payment counts on (spec etapa 2 §3): `settledAt` is the form's day or the instant of "mark as
 * paid" and the payroll. The rule of calendarDay.
 */
export const paymentDay = calendarDay;

/**
 * The calendar day of a stored date (calendarDay) in the screen's language, "15/01/2027" or "01/15/2027"; "—" without
 * a value. Formatted in UTC, so the server (UTC) and the browser (Brasília) write the same text.
 */
export function formatCalendarDay(
  d: Date | string | null | undefined,
  locale = "pt-BR",
  opts: Pick<Intl.DateTimeFormatOptions, "day" | "month" | "year"> = {},
): string {
  if (!d) return "—";
  return new Intl.DateTimeFormat(locale, { day: "2-digit", month: "2-digit", year: "numeric", ...opts, timeZone: "UTC" })
    .format(dayToDate(calendarDay(d)));
}
