import "server-only";
import type { BudgetNodeKind, BudgetVersionStatus } from "@prisma/client";
import { tenantDb } from "@/lib/tenant-db";
import { summary, toD } from "@/lib/budget/engine";

export type TreeNode = {
  id: string;
  parentId: string | null;
  /** The order among siblings, from 1 (the approval's blockers read the tree's order: plan 7c-3b-1, D4). */
  position: number;
  depth: number;
  kind: BudgetNodeKind;
  code: string | null;
  name: string;
  unit: string | null;
  quantity: string | null;
  unitCost: string | null;
  unitPrice: string | null;
  totalCost: string;
  totalPrice: string;
  noCost: boolean;
  /** Not in the version's table (the month change, 7c-3b-2): blocks the approval. */
  notFound: boolean;
  /** For a group: the lines without cost under it, out of its total (plan D7); never a "não encontrado" one. */
  noCostBelow: number;
  /** For a group: the lines "não encontrado" under it, out of its total (plan 7c-3b-2, D6). */
  notFoundBelow: number;
};

export type BudgetTree = {
  versionId: string;
  version: number;
  status: BudgetVersionStatus;
  /** Depth first, by position: the order the screen shows. */
  nodes: TreeNode[];
  summary: { cost: string; price: string; taxes: string; bdi: string; noCost: number; notFound: number };
};

/** A version's nodes in the screen's order, with the "sem custo" counts and the summary (spec §3). null when the
 *  version is not this company's. */
export async function getBudgetTree(organizationId: string, versionId: string): Promise<BudgetTree | null> {
  const db = tenantDb(organizationId);
  const v = await db.budgetVersion.findFirst({
    where: { id: versionId },
    select: { id: true, version: true, status: true, tax: true, totalCost: true, totalPrice: true },
  });
  if (!v) return null;
  const rows = await db.budgetNode.findMany({
    where: { versionId },
    orderBy: [{ depth: "asc" }, { position: "asc" }],
    select: {
      id: true,
      parentId: true,
      position: true,
      depth: true,
      kind: true,
      code: true,
      name: true,
      unit: true,
      quantity: true,
      unitCost: true,
      unitPrice: true,
      totalCost: true,
      totalPrice: true,
      noCost: true,
      notFound: true,
    },
  });
  const children = new Map<string | null, typeof rows>();
  for (const r of rows) {
    const list = children.get(r.parentId);
    if (list) list.push(r);
    else children.set(r.parentId, [r]);
  }
  const nodes: TreeNode[] = [];
  // The "sem custo" and the "não encontrado" counted apart (plan 7c-3b-2, D6): a line not found has no cost too.
  const walk = (parentId: string | null): { noCost: number; notFound: number } => {
    let noCost = 0;
    let notFound = 0;
    for (const r of children.get(parentId) ?? []) {
      const node: TreeNode = {
        id: r.id,
        parentId: r.parentId,
        position: r.position,
        depth: r.depth,
        kind: r.kind,
        code: r.code,
        name: r.name,
        unit: r.unit,
        quantity: r.quantity === null ? null : r.quantity.toFixed(3),
        unitCost: r.unitCost === null ? null : r.unitCost.toFixed(2),
        unitPrice: r.unitPrice === null ? null : r.unitPrice.toFixed(2),
        totalCost: r.totalCost.toFixed(2),
        totalPrice: r.totalPrice.toFixed(2),
        noCost: r.kind !== "GROUP" && r.unitCost === null && !r.notFound,
        notFound: r.notFound,
        noCostBelow: 0,
        notFoundBelow: 0,
      };
      nodes.push(node);
      if (r.kind === "GROUP") {
        const below = walk(r.id);
        node.noCostBelow = below.noCost;
        node.notFoundBelow = below.notFound;
        noCost += below.noCost;
        notFound += below.notFound;
      } else if (node.notFound) notFound += 1;
      else if (node.noCost) noCost += 1;
    }
    return { noCost, notFound };
  };
  const { noCost, notFound } = walk(null);
  const s = summary(toD(v.totalCost), toD(v.totalPrice), toD(v.tax));
  return {
    versionId: v.id,
    version: v.version,
    status: v.status,
    nodes,
    summary: { cost: s.cost.toFixed(2), price: s.price.toFixed(2), taxes: s.taxes.toFixed(2), bdi: s.bdi.toFixed(2), noCost, notFound },
  };
}
