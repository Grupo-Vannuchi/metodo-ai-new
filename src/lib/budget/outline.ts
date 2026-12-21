/**
 * The outline numbers of a budget tree ("1", "1.2", "1.2.3"; plan 7d, D1): each node's place among its siblings, in
 * the order they come. The nodes in depth-first order, a parent before its children (getBudgetTree's order). Pure
 * and with no imports: the budget screen (a client component) numbers its rows with it too (E4).
 */
export function outline(nodes: readonly { id: string; parentId: string | null }[]): Map<string, string> {
  const out = new Map<string, string>();
  const seen = new Map<string | null, number>();
  for (const n of nodes) {
    const place = (seen.get(n.parentId) ?? 0) + 1;
    seen.set(n.parentId, place);
    const parent = n.parentId === null ? undefined : out.get(n.parentId);
    out.set(n.id, parent === undefined ? String(place) : `${parent}.${place}`);
  }
  return out;
}
