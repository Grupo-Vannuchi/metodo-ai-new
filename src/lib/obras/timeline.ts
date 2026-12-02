/**
 * The obra's timeline (spec §6): derived, no table of its own. Each source brings at most one page of its newest
 * events before the cursor; this merges them, newest first, and cuts at the page size.
 */
export type TimelineEvent =
  | { kind: "obra_created"; at: Date; userId: string | null }
  | { kind: "rdo_opened"; at: Date; userId: string | null; rdoId: string; number: number }
  | {
      kind: "rdo_move";
      at: Date;
      userId: string | null;
      rdoId: string;
      number: number;
      move: "submitted" | "approved" | "returned" | "reopened";
      note: string | null;
    }
  | {
      kind: "occurrence_created" | "occurrence_resolved";
      at: Date;
      userId: string | null;
      occurrenceId: string;
      occurrenceKind: string;
    }
  | { kind: "document"; at: Date; userId: string | null; name: string };

/**
 * Newest first; `next` is the instant of the last event shown when there are older ones, else null. Each source
 * brings `take + 1` (listObraTimeline), so "more than `take`" means there is a next page. A tie at the cut goes
 * whole into this page: the next page asks for events `<` that instant, so a tied event left out would never show.
 * `take + 1` per source covers a tie of up to one event beyond the page within the same source; three events of one
 * source in the same millisecond at the cut could still lose the cursor (theoretical, accepted).
 */
export function mergeTimeline(lists: TimelineEvent[][], take: number): { events: TimelineEvent[]; next: Date | null } {
  const all = lists.flat().sort((a, b) => b.at.getTime() - a.at.getTime());
  let end = Math.min(take, all.length);
  while (end > 0 && end < all.length && all[end].at.getTime() === all[end - 1].at.getTime()) end++;
  const events = all.slice(0, end);
  return { events, next: all.length > end ? events[events.length - 1].at : null };
}
