import { D, MAX_UNIT, TooLarge, fits, toD, type Dec } from "@/lib/budget/engine";
import { outline } from "@/lib/budget/outline";

/** The levels of a generated proposal (spec §4): each node at the level becomes a line; a shallower service goes as
 *  it is. A stage is depth 1, a sub-stage depth 2. */
export const PROPOSAL_LEVELS = ["STAGE", "SUBSTAGE", "SERVICE"] as const;
export type ProposalLevel = (typeof PROPOSAL_LEVELS)[number];
const LEVEL_DEPTH: Record<ProposalLevel, number> = { STAGE: 1, SUBSTAGE: 2, SERVICE: Number.POSITIVE_INFINITY };

/** What the lines read of the tree (getBudgetTree's TreeNode fits), depth first, money as text. No cost (P6). */
export type LineNode = {
  id: string;
  parentId: string | null;
  depth: number;
  kind: "GROUP" | "COMPOSITION" | "INPUT" | "FREE";
  name: string;
  unit: string | null;
  quantity: string | null;
  unitPrice: string | null;
  totalPrice: string;
};

/** A proposal line, as proposal_items takes it: the sale price only. */
export type ProposalLine = {
  name: string;
  description: string | null;
  unit: string | null;
  quantity: string;
  unitPrice: string;
  total: string;
};

/** The lines do not add up to the version's total: a bug, never the person's input (an approved version is frozen). */
export class ProposalMismatch extends Error {
  constructor(sum: string, expected: string) {
    super(`proposal lines add up to ${sum}, the version to ${expected}`);
    this.name = "ProposalMismatch";
  }
}

/** Between the parents in a line's description (E3). */
const PATH_SEP = " › ";

/**
 * The lines of the proposal of an approved version (spec §4; plan 7d, D1, E1–E3): a group at the level is one line,
 * "vb", quantity 1, its total as the PU; a service at or above the level is its quantity, unit and sale PU. The name
 * carries the outline number; the description, the path of the parents ("1 Fundação › 1.2 Estrutura"); no SINAPI
 * code (E1). The sum must be the version's total to the cent; a PU, a line total or the total past the proposal's
 * Decimal(14,2) throws TooLarge (P2).
 */
export function proposalLines(
  nodes: readonly LineNode[],
  level: ProposalLevel,
  expectedTotal: string,
): { items: ProposalLine[]; total: string } {
  const numbers = outline(nodes);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const label = (n: LineNode) => `${numbers.get(n.id)} ${n.name}`;
  const path = (n: LineNode): string | null => {
    const parts: string[] = [];
    let p = n.parentId === null ? undefined : byId.get(n.parentId);
    while (p) {
      parts.unshift(label(p));
      p = p.parentId === null ? undefined : byId.get(p.parentId);
    }
    return parts.length > 0 ? parts.join(PATH_SEP) : null;
  };
  const max = LEVEL_DEPTH[level];
  const items: ProposalLine[] = [];
  let sum: Dec = new D(0);
  const push = (line: ProposalLine) => {
    if (!fits(toD(line.unitPrice), MAX_UNIT) || !fits(toD(line.total), MAX_UNIT)) throw new TooLarge();
    sum = sum.plus(toD(line.total));
    items.push(line);
  };
  for (const n of nodes) {
    // Under a line already made: its ancestor at the level is a group (a service has no children).
    if (n.depth > max) continue;
    if (n.kind === "GROUP") {
      // A group above the level: its children make the lines.
      if (n.depth < max) continue;
      push({ name: label(n), description: path(n), unit: "vb", quantity: "1", unitPrice: n.totalPrice, total: n.totalPrice });
      continue;
    }
    if (n.quantity === null || n.unitPrice === null) throw new Error(`service ${n.id} without quantity or price`);
    push({ name: label(n), description: path(n), unit: n.unit, quantity: n.quantity, unitPrice: n.unitPrice, total: n.totalPrice });
  }
  const expected = toD(expectedTotal);
  if (!sum.eq(expected)) throw new ProposalMismatch(sum.toFixed(2), expected.toFixed(2));
  if (!fits(sum, MAX_UNIT)) throw new TooLarge();
  return { items, total: sum.toFixed(2) };
}

/** The most stages the AI reads of a generated proposal (spec §4; plan 7d, D7). */
export const AI_STAGES_MAX = 50;

/** The AI's items for a generated proposal (D7): its first stages, numbered, with a name and quantity 1 only (no price,
 *  no cost: P6), and how many stages more. `first` in position order; `count` all the stages. */
export function aiStageItems(
  first: readonly { name: string }[],
  count: number,
): { items: { name: string; description: string; quantity: number }[]; more: number } {
  const items = first.slice(0, AI_STAGES_MAX).map((s, i) => ({ name: `${i + 1} ${s.name}`, description: "", quantity: 1 }));
  return { items, more: Math.max(0, count - items.length) };
}
