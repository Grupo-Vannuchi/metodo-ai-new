/**
 * The schedule (cronograma) of an obra, pure (no server-only): check:obras, the actions and the screen use it. An item
 * without children is an activity when it has both dates, or an "undated" item (a group still empty, or one that lost
 * its last child); an item with children is a group, whose dates and value come from its descendants (spec etapa 2 §1).
 * An undated item may have a planned value (Orçamentos §5.1): it adds to its group and to the Custos tab, never to the
 * weights, the % nor the S curve, which read dated activities only.
 * The code ("1.2.3") is never stored: it comes from the order among siblings. The stored position only orders: gaps do
 * not matter, and ties fall back to createdAt, then id. The progress (4b) comes from the RDOs (src/lib/obras/progress.ts):
 * an activity's % is the one of its latest approved RDO; a group's is the weighted mean of its activities (spec etapa 2 §3).
 */
import { dateToDay, dayToDate, isDay } from "@/lib/obras/dates";

export const SCHEDULE_MAX_ITEMS = 500;
export const SCHEDULE_MAX_DEPTH = 4;
export const ACTIVITY_NAME_MAX = 160;
export const ACTIVITY_BUDGET_MAX = 999_999_999_999.99;
/** Activity dates fall in this range, on the screen and in the spreadsheet: a mistyped year never stretches the curve. */
export const SCHEDULE_FIRST_DAY = "2000-01-01";
export const SCHEDULE_LAST_DAY = "2100-12-31";
/** The most of a text cell the spreadsheet import reads; the server's zod caps each projected cell at the same size. */
export const SCHEDULE_CELL_MAX = 500;

const DAY_MS = 86_400_000;

/** A real day "AAAA-MM-DD" inside the schedule range. */
export function isScheduleDay(s: string): boolean {
  return isDay(s) && s >= SCHEDULE_FIRST_DAY && s <= SCHEDULE_LAST_DAY;
}

/** Calendar days from start to end, both included. */
export function scheduleDays(start: string, end: string): number {
  return Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / DAY_MS) + 1;
}

/** An item as stored (budget already a number, or null when the member may not see it). */
export type ActivityRecord = {
  id: string;
  parentId: string | null;
  position: number;
  createdAt: Date;
  name: string;
  startDate: Date | null;
  endDate: Date | null;
  budget: number | null;
};

export type ScheduleKind = "activity" | "group" | "undated";
export type ScheduleSituation = "done" | "late" | "onTime" | "noDates";

/** An activity's official progress (spec §2), as src/lib/obras/progress.ts computes it from the RDOs. */
export type OfficialProgress = {
  /** The % of the APPROVED RDO of the latest day pointing at it (0 when none). */
  percent: number;
  /** The latest SUBMITTED RDO of a later day than the official one (any day, when none is approved). */
  pending: { percent: number; day: string } | null;
};

/** What buildSchedule takes from the RDOs: the official % by activity, and every activity some RDO points at. */
export type ScheduleProgress = {
  official: ReadonlyMap<string, OfficialProgress>;
  /** Pointed at by any RDO line, a draft's too: never deleted, turned into a group nor replaced by an import. */
  reported: ReadonlySet<string>;
};
export const NO_PROGRESS: ScheduleProgress = { official: new Map(), reported: new Set() };

/** One line of the schedule, in display order. Dates as "AAAA-MM-DD" (serializable to the client). */
export type ScheduleRow = {
  id: string;
  parentId: string | null;
  position: number;
  code: string;
  depth: number;
  /** Levels of the subtree, the item included (1 for an item without children). */
  height: number;
  childCount: number;
  name: string;
  kind: ScheduleKind;
  start: string | null;
  end: string | null;
  days: number | null;
  budget: number | null;
  /** Activity: its official %; group: the weighted mean of its dated activities; null without dated activities. */
  percent: number | null;
  /** Activity only: a newer submitted RDO waiting for approval. */
  pending: { percent: number; day: string } | null;
  /** Activity only: some RDO points at it (see ScheduleProgress.reported). */
  locked: boolean;
  situation: ScheduleSituation;
};

export type WeightBasis = "budget" | "duration";

/**
 * The weight of each dated activity (spec §3, accepted by Eduardo on 04/12/2026): its value when EVERY dated activity
 * has one above 0, otherwise its duration in days (never mixed). Not normalized: a group divides by its own sum.
 */
export function activityWeights(rows: readonly Pick<ScheduleRow, "id" | "kind" | "days" | "budget">[]): {
  by: WeightBasis;
  weight: Map<string, number>;
} {
  const leaves = rows.filter((r) => r.kind === "activity");
  const byBudget = leaves.length > 0 && leaves.every((r) => r.budget !== null && r.budget > 0);
  return {
    by: byBudget ? "budget" : "duration",
    weight: new Map(leaves.map((r) => [r.id, byBudget ? (r.budget ?? 0) : (r.days ?? 0)])),
  };
}

function siblingOrder(a: ActivityRecord, b: ActivityRecord): number {
  return (
    a.position - b.position ||
    a.createdAt.getTime() - b.createdAt.getTime() ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

type Span = { start: string | null; end: string | null; budget: number | null; height: number };

/**
 * The rows in display order (depth first, siblings in order), each with its code, depth and height, and the values a
 * group takes from its descendants: first start, last end, sum of values (null when none has one). Then the progress
 * (spec §1, §3): an activity is done at 100%, late when it ended before `today` (the Brasília day) below 100%, on time
 * otherwise; a group has the weighted % of its dated activities (activityWeights, rounded down, 100 only when all are),
 * is done when all of them are and late when any is. A record whose parent is not in the list shows at the root; a
 * cycle (never made by the actions, which hold the obra's lock) shows at the end of the first level instead of looping.
 */
export function buildSchedule(
  records: readonly ActivityRecord[],
  today: string,
  progress: ScheduleProgress = NO_PROGRESS,
): ScheduleRow[] {
  const known = new Set(records.map((r) => r.id));
  const kids = new Map<string, ActivityRecord[]>();
  const roots: ActivityRecord[] = [];
  for (const r of records) {
    if (r.parentId !== null && r.parentId !== r.id && known.has(r.parentId)) {
      const list = kids.get(r.parentId);
      if (list) list.push(r);
      else kids.set(r.parentId, [r]);
    } else roots.push(r);
  }
  for (const list of kids.values()) list.sort(siblingOrder);
  roots.sort(siblingOrder);

  const out: ScheduleRow[] = [];
  const seen = new Set<string>();

  function walk(r: ActivityRecord, code: string, depth: number): Span {
    seen.add(r.id);
    const index = out.length;
    out.push({
      id: r.id,
      parentId: r.parentId,
      position: r.position,
      code,
      depth,
      height: 1,
      childCount: 0,
      name: r.name,
      kind: "undated",
      start: null,
      end: null,
      days: null,
      budget: null,
      percent: null,
      pending: null,
      locked: false,
      situation: "noDates",
    });
    const children = (kids.get(r.id) ?? []).filter((c) => !seen.has(c.id));
    if (children.length === 0) {
      if (!r.startDate || !r.endDate) {
        // Orçamentos §5.1: an undated item may have a planned value. It adds to its group and to the Custos tab, never
        // to the weights, the % nor the S curve (they read dated activities only).
        out[index] = { ...out[index], budget: r.budget };
        return { start: null, end: null, budget: r.budget, height: 1 };
      }
      const start = dateToDay(r.startDate);
      const end = dateToDay(r.endDate);
      const official = progress.official.get(r.id);
      const percent = official?.percent ?? 0;
      out[index] = {
        ...out[index],
        kind: "activity",
        start,
        end,
        days: scheduleDays(start, end),
        budget: r.budget,
        percent,
        pending: official?.pending ?? null,
        locked: progress.reported.has(r.id),
        situation: percent >= 100 ? "done" : end < today ? "late" : "onTime",
      };
      return { start, end, budget: r.budget, height: 1 };
    }
    const span: Span = { start: null, end: null, budget: null, height: 0 };
    for (const [i, c] of children.entries()) {
      const s = walk(c, `${code}.${i + 1}`, depth + 1);
      if (s.start !== null && (span.start === null || s.start < span.start)) span.start = s.start;
      if (s.end !== null && (span.end === null || s.end > span.end)) span.end = s.end;
      if (s.budget !== null) span.budget = Math.round(((span.budget ?? 0) + s.budget) * 100) / 100;
      span.height = Math.max(span.height, s.height);
    }
    span.height += 1;
    out[index] = {
      ...out[index],
      kind: "group",
      height: span.height,
      childCount: children.length,
      start: span.start,
      end: span.end,
      days: span.start !== null && span.end !== null ? scheduleDays(span.start, span.end) : null,
      budget: span.budget,
    };
    return span;
  }

  for (const [i, r] of roots.entries()) walk(r, String(i + 1), 1);
  let next = roots.length;
  for (const r of [...records].sort(siblingOrder)) if (!seen.has(r.id)) walk(r, String(++next), 1);

  // A group's descendants follow it in `out` (depth first), up to the next row at its depth or above.
  const { weight } = activityWeights(out);
  for (const [i, g] of out.entries()) {
    if (g.kind !== "group") continue;
    let sum = 0;
    let weighted = 0;
    let dated = 0;
    let done = 0;
    let late = false;
    for (let j = i + 1; j < out.length && out[j].depth > g.depth; j++) {
      const a = out[j];
      if (a.kind !== "activity") continue;
      const w = weight.get(a.id) ?? 0;
      sum += w;
      weighted += w * (a.percent ?? 0);
      dated++;
      if (a.situation === "done") done++;
      else if (a.situation === "late") late = true;
    }
    if (dated === 0) continue; // percent null, "noDates"
    g.percent = done === dated ? 100 : sum > 0 ? Math.min(99, Math.floor(weighted / sum + 1e-9)) : 0;
    g.situation = done === dated ? "done" : late ? "late" : "onTime";
  }
  return out;
}

/**
 * Whether turning this item into a group clears something (spec etapa 2 §1; Orçamentos §5.1): an activity loses its
 * dates and value, an undated item its value. A sub-item or a move into it then asks first (needs_confirm).
 */
export function clearsAsParent(row: Pick<ScheduleRow, "kind" | "budget">): boolean {
  return row.kind === "activity" || (row.kind === "undated" && row.budget !== null);
}

/** Dates and value as stored: both dates or none; the value with or without dates (Orçamentos §5.1); 0 = none. */
export function activityFields(v: { startDate?: string; endDate?: string; budget?: number | null }) {
  const dated = Boolean(v.startDate && v.endDate);
  return {
    startDate: dated ? dayToDate(v.startDate!) : null,
    endDate: dated ? dayToDate(v.endDate!) : null,
    budget: v.budget != null && v.budget > 0 ? Math.round(v.budget * 100) / 100 : null,
  };
}

export type MoveTarget = { parentId: string | null; converts: boolean };

/**
 * Where an item may go (spec §1, "Mover"): the first level (when it is not there) or any item outside its own subtree,
 * other than its current parent, as long as the moved subtree still fits in SCHEDULE_MAX_DEPTH levels. `converts` = the
 * new parent loses something when it becomes a group (clearsAsParent: its dates and value are cleared, after a
 * confirmation). `rows` in display order, as buildSchedule returns them (parents before children: one pass finds the
 * subtree).
 */
export function moveTargets(rows: readonly ScheduleRow[], id: string): MoveTarget[] {
  const self = rows.find((r) => r.id === id);
  if (!self) return [];
  const inside = new Set([id]);
  for (const r of rows) if (r.parentId !== null && inside.has(r.parentId)) inside.add(r.id);
  const targets: MoveTarget[] = [];
  if (self.depth > 1) targets.push({ parentId: null, converts: false });
  for (const r of rows) {
    if (inside.has(r.id) || r.id === self.parentId) continue;
    if (r.depth + self.height > SCHEDULE_MAX_DEPTH) continue;
    targets.push({ parentId: r.id, converts: clearsAsParent(r) });
  }
  return targets;
}
