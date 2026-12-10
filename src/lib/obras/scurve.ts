/**
 * The S curve of an obra's schedule and the numbers of its Geral tab (spec etapa 2 §3), pure (no server-only):
 * check:obras, the queries and the screen use it. Computed on each read from buildSchedule's rows, the RDO progress
 * lines (only APPROVED counts, as of each day) and, for the paid line, the obra's settled expenses by paymentDay.
 */
import {
  activityWeights,
  scheduleDays,
  type ScheduleRow,
  type ScheduleSituation,
  type WeightBasis,
} from "@/lib/obras/schedule";
import type { ProgressEntry } from "@/lib/obras/progress";

/** Weekly points up to this many; monthly past it (spec §3). */
export const SCURVE_MAX_WEEKS = 104;
/** 20 years of monthly points; past it the curve is not drawn and the screen asks to check the dates. */
export const SCURVE_MAX_MONTHS = 240;
/** Activities listed in the Geral's "this week" (the rest by the link to the Planejamento tab). */
export const WEEK_PLAN_MAX = 30;

const DAY_MS = 86_400_000;
const toMs = (day: string) => Date.parse(`${day}T00:00:00Z`);
const fromMs = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/** Down to one decimal, with room for floating point (99.99999999 of a sum of 100s is 100). */
const floor1 = (x: number) => Math.floor(x * 10 + 1e-6) / 10;
const floor0 = (x: number) => Math.floor(x + 1e-6);
const cents = (x: number) => Math.round(x * 100) / 100;

export function addDays(day: string, n: number): string {
  return fromMs(toMs(day) + n * DAY_MS);
}

/** Monday and Sunday of the week (Monday to Sunday) of `day`. */
export function weekOf(day: string): { monday: string; sunday: string } {
  const dow = new Date(toMs(day)).getUTCDay(); // 0 = Sunday
  const monday = addDays(day, -((dow + 6) % 7));
  return { monday, sunday: addDays(monday, 6) };
}

/** First and last day of the month of `day`. */
export function monthOf(day: string): { first: string; last: string } {
  const first = `${day.slice(0, 7)}-01`;
  const d = new Date(toMs(first));
  return { first, last: fromMs(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)) };
}

/** The planned share of an activity done on day `d` (spec §3): 0 before its start, 1 from its end on, linear between. */
export function plannedFraction(start: string, end: string, d: string): number {
  if (d < start) return 0;
  if (d >= end) return 1;
  return scheduleDays(start, d) / scheduleDays(start, end);
}

/** One point of the curve: the period it sums up (`from` … `day`), valued on `day`. */
export type CurvePeriod = { from: string; day: string };

/**
 * The points from `first` to `last` (spec §3): one per week, Monday to Sunday, valued on its Sunday; one per month,
 * valued on its last day, past SCURVE_MAX_WEEKS weeks; null past SCURVE_MAX_MONTHS months.
 */
export function curveAxis(first: string, last: string): { step: "week" | "month"; periods: CurvePeriod[] } | null {
  const weeks: CurvePeriod[] = [];
  for (let m = weekOf(first).monday; m <= last && weeks.length <= SCURVE_MAX_WEEKS; m = addDays(m, 7)) {
    weeks.push({ from: m, day: addDays(m, 6) });
  }
  if (weeks.length <= SCURVE_MAX_WEEKS) return { step: "week", periods: weeks };
  const months: CurvePeriod[] = [];
  for (let f = monthOf(first).first; f <= last && months.length <= SCURVE_MAX_MONTHS; f = addDays(monthOf(f).last, 1)) {
    months.push({ from: f, day: monthOf(f).last });
  }
  return months.length <= SCURVE_MAX_MONTHS ? { step: "month", periods: months } : null;
}

/**
 * The approved % of each activity on any day (spec §3, p_i(d)): the APPROVED RDO of the latest day up to `d`
 * included; 0 before any. A submitted or draft RDO never counts. On the last day it is officialProgress's %.
 */
export function approvedHistory(entries: readonly ProgressEntry[]): (activityId: string, d: string) => number {
  const by = new Map<string, { day: string; percent: number }[]>();
  for (const e of entries) {
    if (e.status !== "APPROVED") continue;
    const list = by.get(e.activityId);
    if (list) list.push({ day: e.day, percent: e.percent });
    else by.set(e.activityId, [{ day: e.day, percent: e.percent }]);
  }
  for (const list of by.values()) list.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  return (activityId, d) => {
    const list = by.get(activityId);
    if (!list) return 0;
    let lo = 0;
    let hi = list.length - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid].day <= d) {
        found = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return found === -1 ? 0 : list[found].percent;
  };
}

/** A settled expense of the obra on its paymentDay. */
export type Payment = { day: string; amount: number };

export type SCurvePoint = CurvePeriod & {
  /** Physical planned %, one decimal rounded down. */
  planned: number;
  /**
   * Physical actual %, one decimal rounded down, 100 only when every activity is at 100 (as a group's %); null when
   * the period starts after the curve's today.
   */
  actual: number | null;
  /** R$ (cents): null without a value in any activity or without permission (spec §4). */
  plannedValue: number | null;
  measuredValue: number | null;
  /** R$ (cents): null without the finance screen. */
  paidValue: number | null;
};

export type SCurve = {
  step: "week" | "month";
  /** The curve's "today" (the vertical line): see curveToday. */
  asOf: string;
  weightsBy: WeightBasis;
  /** Planned and actual on the curve's today, whole % rounded down (the same numbers as the Geral tab). */
  now: { planned: number; actual: number };
  /** Some activity has a value (and the member may see values): the financial chart exists. */
  financial: boolean;
  /** Dated activities without a value: they count zero in the financial curve, and the screen says how many. */
  withoutBudget: number;
  /** Orçamentos §5.1: the planned value of undated items, out of this curve until they get dates (0 without values). */
  undatedValue: number;
  /** The paid line exists (finance screen and a financial chart). */
  paid: boolean;
  points: SCurvePoint[];
};

/** null = no dated activity (no curve); tooLong = more than 20 years (the screen asks to check the dates). */
export type SCurveResult = SCurve | { tooLong: true } | null;

type Dated = ScheduleRow & { start: string; end: string };

function datedActivities(rows: readonly ScheduleRow[]): Dated[] {
  return rows.filter((r): r is Dated => r.kind === "activity" && r.start !== null && r.end !== null);
}

type Weighing = { by: WeightBasis; weight: Map<string, number>; total: number };

function weigh(acts: readonly Dated[]): Weighing {
  const { by, weight } = activityWeights(acts);
  let total = 0;
  for (const a of acts) total += weight.get(a.id) ?? 0;
  return { by, weight, total };
}

/** The weighted physical planned and actual % on day `d` (raw, not rounded), and whether every activity is at 100. */
function physicalAt(
  acts: readonly Dated[],
  w: Weighing,
  p: (activityId: string, d: string) => number,
  d: string,
): { planned: number; actual: number; done: boolean } {
  let planned = 0;
  let actual = 0;
  let done = true;
  for (const a of acts) {
    const weight = w.weight.get(a.id) ?? 0;
    const pct = p(a.id, d);
    planned += weight * plannedFraction(a.start, a.end, d);
    actual += weight * pct;
    if (pct < 100) done = false;
  }
  return { planned: (planned / w.total) * 100, actual: actual / w.total, done };
}

/** The actual %, rounded down, reaching 100 only when every activity is at 100 (as a group's %; nit c of the audit). */
const actualPoint = (at: { actual: number; done: boolean }) => (at.done ? 100 : Math.min(99.9, floor1(at.actual)));
const actualWhole = (at: { actual: number; done: boolean }) => (at.done ? 100 : Math.min(99, floor0(at.actual)));

/**
 * The S curve (spec §3). `rows` = buildSchedule's rows WITH the values (the weights and the financial curve use them;
 * withoutValues takes them out for whoever may not see them). `payments` = null without the finance screen. Each
 * point's actual, measured and paid use min(its day, asOf); a period starting after asOf has none. The last point that
 * has them adds every payment, so the paid line ends at the Geral's "Pago". Undated items never enter the curve, even
 * with a value (Orçamentos §5.1): their sum comes apart, in undatedValue, so the screen says how much is out.
 */
export function buildSCurve(input: {
  rows: readonly ScheduleRow[];
  entries: readonly ProgressEntry[];
  payments: readonly Payment[] | null;
  asOf: string;
}): SCurveResult {
  const acts = datedActivities(input.rows);
  if (acts.length === 0) return null;
  let first = acts[0].start;
  let lastEnd = acts[0].end;
  for (const a of acts) {
    if (a.start < first) first = a.start;
    if (a.end > lastEnd) lastEnd = a.end;
  }
  const axis = curveAxis(first, lastEnd > input.asOf ? lastEnd : input.asOf);
  if (!axis) return { tooLong: true };

  const w = weigh(acts);
  const p = approvedHistory(input.entries);
  const financial = acts.some((a) => (a.budget ?? 0) > 0);
  const payments = financial ? input.payments : null;
  const lastReal = axis.periods.findLastIndex((x) => x.from <= input.asOf);

  const points = axis.periods.map((period, i): SCurvePoint => {
    const real = period.from > input.asOf ? null : period.day < input.asOf ? period.day : input.asOf;
    let plannedValue = 0;
    let measuredValue = 0;
    for (const a of acts) {
      const v = a.budget ?? 0;
      plannedValue += v * plannedFraction(a.start, a.end, period.day);
      if (real !== null) measuredValue += (v * p(a.id, real)) / 100;
    }
    const paid =
      payments && real !== null
        ? payments.reduce((s, x) => s + (x.day <= real || i === lastReal ? x.amount : 0), 0)
        : null;
    return {
      ...period,
      planned: floor1(physicalAt(acts, w, p, period.day).planned),
      actual: real === null ? null : actualPoint(physicalAt(acts, w, p, real)),
      plannedValue: financial ? cents(plannedValue) : null,
      measuredValue: financial && real !== null ? cents(measuredValue) : null,
      paidValue: paid === null ? null : cents(paid),
    };
  });

  const now = physicalAt(acts, w, p, input.asOf);
  return {
    step: axis.step,
    asOf: input.asOf,
    weightsBy: w.by,
    now: { planned: floor0(now.planned), actual: actualWhole(now) },
    financial,
    withoutBudget: acts.filter((a) => !(a.budget !== null && a.budget > 0)).length,
    undatedValue: cents(input.rows.reduce((s, r) => s + (r.kind === "undated" && r.budget !== null ? r.budget : 0), 0)),
    paid: payments !== null,
    points,
  };
}

/** The curve without any amount (spec §4): for whoever sees neither values nor finance. The physical curve stays. */
export function withoutValues(curve: SCurveResult): SCurveResult {
  if (curve === null || "tooLong" in curve) return curve;
  return {
    ...curve,
    financial: false,
    withoutBudget: 0,
    undatedValue: 0,
    paid: false,
    points: curve.points.map((x) => ({ ...x, plannedValue: null, measuredValue: null, paidValue: null })),
  };
}

/**
 * The curve's "today" (spec §3): today; for a DONE or ARCHIVED obra, the later of its last activity end and its last
 * approved RDO, so a closed obra's axis does not grow forever, but never after today (an obra closed before its
 * planned end: cancelled, or delivered early).
 */
export function curveToday(
  today: string,
  closed: boolean,
  lastApproved: string | null,
  rows: readonly ScheduleRow[],
): string {
  if (!closed) return today;
  let end = lastApproved;
  for (const a of datedActivities(rows)) if (end === null || a.end > end) end = a.end;
  return end !== null && end < today ? end : today;
}

export type WeekItem = { id: string; code: string; name: string; percent: number; situation: ScheduleSituation };
export type PlanNumbers = {
  /** Physical planned and actual on the curve's today, whole % rounded down (actual 100 only when all are). */
  planned: number;
  actual: number;
  /** Activities ended before today below 100%. */
  late: number;
  /** Activities with start ≤ Sunday and end ≥ Monday of today's week, in the schedule's order, up to WEEK_PLAN_MAX. */
  week: { monday: string; sunday: string; items: WeekItem[]; more: number };
};

/** The three numbers of the Geral tab (spec §3); null without a dated activity. Never a value. */
export function planNumbers(
  rows: readonly ScheduleRow[],
  entries: readonly ProgressEntry[],
  asOf: string,
  today: string,
): PlanNumbers | null {
  const acts = datedActivities(rows);
  if (acts.length === 0) return null;
  const at = physicalAt(acts, weigh(acts), approvedHistory(entries), asOf);
  const { monday, sunday } = weekOf(today);
  const inWeek = acts.filter((a) => a.start <= sunday && a.end >= monday);
  const items = inWeek.slice(0, WEEK_PLAN_MAX).map((a) => ({
    id: a.id,
    code: a.code,
    name: a.name,
    percent: a.percent ?? 0,
    situation: a.situation,
  }));
  return {
    planned: floor0(at.planned),
    actual: actualWhole(at),
    late: acts.filter((a) => a.situation === "late").length,
    week: { monday, sunday, items, more: inWeek.length - items.length },
  };
}
