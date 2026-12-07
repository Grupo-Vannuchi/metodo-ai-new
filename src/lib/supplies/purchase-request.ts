/**
 * The purchase request of an obra (etapa 3 §1–§2). Pure: check:obras imports it. Stored: OPEN, REFUSED, CLOSED or
 * CANCELED. For OPEN, what the screens show comes from how many lines are in a purchase, computed on each read:
 * canceling or deleting a purchase gives its lines back, and the request shows it by itself.
 */
import type { PurchaseRequestStatus } from "@prisma/client";

export const REQUEST_MAX_LINES = 50;

export const REQUEST_STATUSES = ["OPEN", "REFUSED", "CLOSED", "CANCELED"] as const satisfies readonly PurchaseRequestStatus[];

export type RequestSituation = "OPEN" | "IN_PURCHASE" | "FULFILLED" | "REFUSED" | "CLOSED" | "CANCELED";

/** The filters of the Suprimentos list (§2). PENDING = open with some line still out of a purchase (the default). */
export const REQUEST_FILTERS = ["PENDING", "FULFILLED", "REFUSED", "CLOSED", "CANCELED", "ALL"] as const;
export type RequestFilter = (typeof REQUEST_FILTERS)[number];

/** How many of the request's lines are in a purchase, out of all of them. */
export type RequestCounts = { bought: number; total: number };

/** What a request shows (§1): REFUSED, CLOSED and CANCELED as stored; OPEN by its lines. */
export function requestSituation(status: PurchaseRequestStatus, c: RequestCounts): RequestSituation {
  if (status !== "OPEN") return status;
  if (c.bought === 0) return "OPEN";
  return c.bought < c.total ? "IN_PURCHASE" : "FULFILLED";
}

export type RequestMove = "edit" | "cancel" | "refuse" | "close" | "generate";

/**
 * What may happen to a request now (§1–§2). The page uses it to show the buttons; the action decides again, under the
 * request's lock, with what it read after the lock.
 * - edit, cancel, refuse: OPEN with no line in a purchase;
 * - close: OPEN with part of the lines in a purchase (all of them is "Atendida": nothing to close);
 * - generate: OPEN with some line still out of a purchase.
 * REFUSED, CLOSED and CANCELED never reopen.
 */
export function requestAllows(m: RequestMove, status: PurchaseRequestStatus, c: RequestCounts): boolean {
  if (status !== "OPEN") return false;
  if (m === "close") return c.bought > 0 && c.bought < c.total;
  if (m === "generate") return c.bought < c.total;
  return c.bought === 0;
}

/**
 * Editing a purchase swaps its lines (§2). Each incoming line keeps the request link of the OLD line with the same id;
 * the caller passes only this purchase's old lines, so another purchase's line id counts as unknown. A line without
 * id, an unknown id, or an id repeated after its first use gets null. The link never comes from the client.
 */
export function carryRequestLinks(
  old: readonly { id: string; requestItemId: string | null }[],
  incoming: readonly { id?: string | null }[],
): (string | null)[] {
  const links = new Map(old.map((o) => [o.id, o.requestItemId]));
  const used = new Set<string>();
  return incoming.map(({ id }) => {
    if (!id || used.has(id)) return null;
    used.add(id);
    return links.get(id) ?? null;
  });
}

/** A request line as it goes to the purchase line, "Cimento CP-II (saco)": the purchase line has no unit of its own. */
export function purchaseLineText(description: string, unit: string | null): string {
  return unit ? `${description} (${unit})` : description;
}
