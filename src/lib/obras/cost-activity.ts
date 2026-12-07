/**
 * What saving a purchase or a finance entry does with its obra activity (Obras, etapa 4 §1), pure. Without
 * "server-only": the actions and check:obras import it. `next` is what will be stored (the obra already resolved
 * against the company; the activity as sent, or the stored one when the field is absent); `current` is the stored
 * row on an edit, null on a creation.
 * - "none": no activity (stored null);
 * - "keep": the stored activity with the stored obra: kept without a check (it was checked when saved; one that lost
 *   its dates since then stays);
 * - "clear": the stored activity, but the obra changed or went away: the old obra's activity does not follow;
 * - "refuse": a new activity without an obra (`activity`);
 * - "check": a new activity: checked under the obra's lock in the saving transaction (resolveCostActivity).
 */
export type ActivityStep = "none" | "keep" | "clear" | "refuse" | "check";

type Link = { obraId: string | null; activityId: string | null };

export function activityStep(next: Link, current: Link | null): ActivityStep {
  if (!next.activityId) return "none";
  if (current && next.activityId === current.activityId) {
    return next.obraId && next.obraId === current.obraId ? "keep" : "clear";
  }
  return next.obraId ? "check" : "refuse";
}
