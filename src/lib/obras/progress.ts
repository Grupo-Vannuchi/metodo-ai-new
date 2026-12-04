/**
 * The progress of the schedule's activities as the RDOs report it (spec etapa 2 §2), pure (no server-only): check:obras,
 * the queries, the actions and the RDO editor use it. Nothing is copied to the activity: the % is computed on every
 * read from the RDO lines and their RDO's status and day, so reopening or returning an approved RDO takes it out at once.
 */
import type { OfficialProgress, ScheduleProgress, ScheduleRow } from "@/lib/obras/schedule";

/** Progress lines per RDO (spec §2). */
export const RDO_PROGRESS_MAX_LINES = 50;

export type ProgressStatus = "DRAFT" | "SUBMITTED" | "APPROVED";
/** One progress line of an RDO, with the RDO's day ("AAAA-MM-DD") and status. */
export type ProgressEntry = { activityId: string; percent: number; day: string; status: ProgressStatus };

/**
 * The official % of each activity some line points at (spec §2): the APPROVED RDO of the latest day; pending = the
 * latest SUBMITTED RDO of a later day than that one (any day, when none is approved). DRAFT never counts. With `before`,
 * only RDOs of earlier days count (the "previous" next to a line of the RDO of that day). No tie: one RDO per obra and day.
 */
export function officialProgress(entries: readonly ProgressEntry[], before?: string): Map<string, OfficialProgress> {
  const approved = new Map<string, ProgressEntry>();
  const submitted = new Map<string, ProgressEntry>();
  for (const e of entries) {
    if (before !== undefined && e.day >= before) continue;
    const into = e.status === "APPROVED" ? approved : e.status === "SUBMITTED" ? submitted : null;
    if (!into) continue;
    const seen = into.get(e.activityId);
    if (!seen || e.day > seen.day) into.set(e.activityId, e);
  }
  const out = new Map<string, OfficialProgress>();
  for (const id of new Set([...approved.keys(), ...submitted.keys()])) {
    const a = approved.get(id);
    const s = submitted.get(id);
    out.set(id, {
      percent: a?.percent ?? 0,
      pending: s && (!a || s.day > a.day) ? { percent: s.percent, day: s.day } : null,
    });
  }
  return out;
}

/** What buildSchedule takes: the official % and every activity some RDO points at (a draft too). */
export function scheduleProgress(entries: readonly ProgressEntry[]): ScheduleProgress {
  return { official: officialProgress(entries), reported: new Set(entries.map((e) => e.activityId)) };
}

/**
 * The first line (1 = the first) whose activity is not a dated activity of `rows`, or null when all are: a group, an
 * item without dates, another obra's or company's item, or one that no longer exists (spec §2). `rows` = buildSchedule of
 * the RDO's obra, read under the obra's lock.
 */
export function invalidProgressLine(rows: readonly ScheduleRow[], lines: readonly { activityId: string }[]): number | null {
  const ok = new Set(rows.filter((r) => r.kind === "activity").map((r) => r.id));
  const i = lines.findIndex((l) => !ok.has(l.activityId));
  return i === -1 ? null : i + 1;
}

/** An activity the RDO may point at. Never a value: the RDO never shows R$. */
export type RdoActivityOption = {
  id: string;
  code: string;
  name: string;
  start: string;
  end: string;
  /** The official % before the RDO's day (0 when none). */
  previous: number;
  /** In its period on the RDO's day, or already ended below 100%: listed first. */
  suggested: boolean;
};

/** Every dated activity for the RDO of `day` (spec §2): the suggested first, each part in the schedule's order. */
export function progressChoices(
  rows: readonly ScheduleRow[],
  previous: ReadonlyMap<string, OfficialProgress>,
  day: string,
): RdoActivityOption[] {
  const all: RdoActivityOption[] = [];
  for (const r of rows) {
    if (r.kind !== "activity" || r.start === null || r.end === null) continue;
    const before = previous.get(r.id)?.percent ?? 0;
    all.push({
      id: r.id,
      code: r.code,
      name: r.name,
      start: r.start,
      end: r.end,
      previous: before,
      suggested: (r.start <= day && r.end >= day) || (r.end < day && before < 100),
    });
  }
  return [...all.filter((o) => o.suggested), ...all.filter((o) => !o.suggested)];
}

/** Code, name and display position of every item, from buildSchedule's rows. */
export type ActivityLabels = ReadonlyMap<string, { code: string; name: string; index: number }>;
export function activityLabels(rows: readonly ScheduleRow[]): ActivityLabels {
  return new Map(rows.map((r, index) => [r.id, { code: r.code, name: r.name, index }]));
}

/** A progress line with its activity's code and name, as the RDO, its PDFs and the approval snapshot show it. */
export type ProgressLabel = { activityId: string; code: string; name: string; percent: number };
/** The lines in the schedule's order; "—" for an activity not in `labels` (never expected: the link is RESTRICT). */
export function labelProgress(
  lines: readonly { activityId: string; percent: number }[],
  labels: ActivityLabels | null,
): ProgressLabel[] {
  const at = (id: string) => labels?.get(id)?.index ?? Number.MAX_SAFE_INTEGER;
  return [...lines]
    .sort((a, b) => at(a.activityId) - at(b.activityId))
    .map((l) => ({
      activityId: l.activityId,
      code: labels?.get(l.activityId)?.code ?? "—",
      name: labels?.get(l.activityId)?.name ?? "—",
      percent: l.percent,
    }));
}
