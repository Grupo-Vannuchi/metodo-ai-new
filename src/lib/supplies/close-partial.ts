/**
 * "Encerrar com o recebido" (Obras, etapa 4 §5), pure: what happens to each line of a PARTIAL purchase. Without
 * "server-only": the action and check:obras import it.
 * - nothing received: the line leaves the purchase (deleted, never kept at quantity 0: a RECEIVED line priced above 0
 *   at quantity 0 would enter the price history as a price paid);
 * - received in part: it keeps the quantity received, and its total is received × price, half up, in cents;
 * - received in full: it stays as it is (its stored total, never recomputed).
 * The purchase's total is the sum, in cents. Null when no line received anything: not a partial purchase.
 */
export type CloseLine = { id: string; quantity: number; receivedQty: number; unitPrice: number; total: number };
export type ClosePlan = { drop: string[]; shrink: { id: string; quantity: number; total: number }[]; total: number };

/** Quantities have 3 decimals: below half a thousandth is nothing. */
const EPS = 0.0005;

/** receivedQty (3 decimals) × unitPrice (2 decimals) in cents, half up, in integers (1.005 × 1 → 101, never 100). */
function lineCents(qty: number, price: number): number {
  return Math.round((Math.round(qty * 1000) * Math.round(price * 100)) / 1000);
}

export function closePartialPlan(lines: CloseLine[]): ClosePlan | null {
  const drop: string[] = [];
  const shrink: ClosePlan["shrink"] = [];
  let cents = 0;
  for (const l of lines) {
    if (l.receivedQty <= EPS) {
      drop.push(l.id);
      continue;
    }
    if (l.receivedQty >= l.quantity - EPS) {
      cents += Math.round(l.total * 100);
      continue;
    }
    const total = lineCents(l.receivedQty, l.unitPrice);
    shrink.push({ id: l.id, quantity: l.receivedQty, total: total / 100 });
    cents += total;
  }
  if (drop.length === lines.length) return null;
  return { drop, shrink, total: cents / 100 };
}
