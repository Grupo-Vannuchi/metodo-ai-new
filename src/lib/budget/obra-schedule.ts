import { D, TooLarge, fits, toD, type Dec } from "@/lib/budget/engine";
import { ACTIVITY_BUDGET_MAX, ACTIVITY_NAME_MAX, SCHEDULE_MAX_DEPTH, SCHEDULE_MAX_ITEMS } from "@/lib/obras/schedule";

/** What the schedule reads of a budget node (spec §5.2; plan 7e): money as text. */
export type ScheduleSourceNode = {
  id: string;
  parentId: string | null;
  /** The order among siblings, from 1. */
  position: number;
  depth: number;
  kind: "GROUP" | "COMPOSITION" | "INPUT" | "FREE";
  code: string | null;
  name: string;
  totalCost: string;
};

/** An activity to write: undated; `budget` the leaf's cost as text, null on a group and at 0 (activityFields). */
export type BudgetScheduleItem = {
  key: string;
  parentKey: string | null;
  depth: number;
  position: number;
  name: string;
  budget: string | null;
};

export type ScheduleLevelOption = { level: number; items: number; cuts: boolean; fits: boolean };
export type ScheduleLevelPlan = { options: ScheduleLevelOption[]; defaultLevel: number | null; whole: boolean };

/** The leaves do not add up to the version's cost: a bug, never the person's input (an approved version is frozen). */
export class ScheduleMismatch extends Error {
  constructor(sum: string, expected: string) {
    super(`schedule leaves add up to ${sum}, the version's cost to ${expected}`);
    this.name = "ScheduleMismatch";
  }
}

/** A cut level: an integer from 1 to the schedule's depth (plan 7e, D2). Never trusted from the client. */
export function isScheduleLevel(x: unknown): x is number {
  return typeof x === "number" && Number.isInteger(x) && x >= 1 && x <= SCHEDULE_MAX_DEPTH;
}

/**
 * The cut levels of a version (spec §5.2; plan 7e, D1) from how many nodes it has at each depth: at level L the
 * schedule has every node down to L; it `cuts` when a node is deeper (a node at L then stands for what is below it).
 * The default is the deepest level within SCHEDULE_MAX_ITEMS; `whole` when that level cuts nothing (1:1). A node at
 * depth 5 (a service under a level-4 group) is always cut at 4.
 */
export function scheduleLevels(counts: readonly { depth: number; count: number }[]): ScheduleLevelPlan {
  const deepest = Math.max(0, ...counts.filter((c) => c.count > 0).map((c) => c.depth));
  const options: ScheduleLevelOption[] = [];
  for (let level = 1; level <= Math.min(SCHEDULE_MAX_DEPTH, deepest); level++) {
    const items = counts.reduce((s, c) => (c.depth <= level ? s + c.count : s), 0);
    options.push({ level, items, cuts: deepest > level, fits: items <= SCHEDULE_MAX_ITEMS });
  }
  const best = options.filter((o) => o.fits).at(-1) ?? null;
  return { options, defaultLevel: best?.level ?? null, whole: best !== null && !best.cuts };
}

/**
 * A text within `max` by the zod's `.length` (plan 7e, A3, B6): the first max − 1 and "…", without splitting a
 * surrogate pair. The activity's name and the new obra's name (OBRA_NAME_MAX) share it.
 */
export function cutName(text: string, max: number): string {
  if (text.length <= max) return text;
  let cut = text.slice(0, max - 1);
  const last = cut.charCodeAt(cut.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1);
  return `${cut}…`;
}

/**
 * An activity's name (spec §5.2; plan 7e, D3, A3): a SINAPI line's code before its name; a group's and a free item's
 * name as it is; cut at ACTIVITY_NAME_MAX.
 */
export function scheduleName(n: Pick<ScheduleSourceNode, "kind" | "code" | "name">): string {
  const full = (n.kind === "COMPOSITION" || n.kind === "INPUT") && n.code ? `${n.code} ${n.name}` : n.name;
  return cutName(full, ACTIVITY_NAME_MAX);
}

/**
 * The undated schedule of an approved version cut at `level` (spec §5.2; plan 7e, D1, A2): the nodes down to the
 * level in the budget's order. A leaf is a service, a group at the level (its stored totalCost is the Σ below it) or
 * a group without children: its planned value is its cost (null at 0); a group above the cut gets null (its value
 * comes from its children, as in the spreadsheet). The leaves must add up to the version's cost to the cent
 * (ScheduleMismatch); a leaf past the activity's Decimal(14,2) throws TooLarge.
 */
export function budgetSchedule(
  nodes: readonly ScheduleSourceNode[],
  level: number,
  expectedCost: string,
): BudgetScheduleItem[] {
  if (!isScheduleLevel(level)) throw new RangeError(`schedule level ${level}`);
  const children = new Map<string | null, ScheduleSourceNode[]>();
  for (const n of nodes) {
    if (n.depth > level) continue;
    const list = children.get(n.parentId);
    if (list) list.push(n);
    else children.set(n.parentId, [n]);
  }
  for (const list of children.values()) {
    list.sort((a, b) => a.position - b.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }
  const max = toD(ACTIVITY_BUDGET_MAX);
  const items: BudgetScheduleItem[] = [];
  let sum: Dec = new D(0);
  const walk = (parentId: string | null) => {
    for (const [i, n] of (children.get(parentId) ?? []).entries()) {
      // A group at the level has no children in the map (they were filtered out above), so it is a leaf here.
      const leaf = n.kind !== "GROUP" || !children.has(n.id);
      let budget: string | null = null;
      if (leaf) {
        const cost = toD(n.totalCost);
        if (!fits(cost, max)) throw new TooLarge();
        sum = sum.plus(cost);
        budget = cost.gt(0) ? cost.toFixed(2) : null;
      }
      items.push({ key: n.id, parentKey: n.parentId, depth: n.depth, position: i + 1, name: scheduleName(n), budget });
      if (!leaf) walk(n.id);
    }
  };
  walk(null);
  const expected = toD(expectedCost);
  if (!sum.eq(expected)) throw new ScheduleMismatch(sum.toFixed(2), expected.toFixed(2));
  return items;
}
