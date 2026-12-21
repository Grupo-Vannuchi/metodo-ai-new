import "server-only";
import type { Prisma } from "@prisma/client";
import { tenantDb, type TenantDb } from "@/lib/tenant-db";
import { MAX_UNIT, TooLarge, compositionCost, fits, inputCost, money, rollUp, toD, type Dec } from "@/lib/budget/engine";
import { priceBookFor } from "@/lib/budget/pricing";
import {
  BUDGET_GROUP_MAX_DEPTH,
  BUDGET_MAX_NODES,
  BUDGET_SERVICE_MAX_DEPTH,
  type CatalogChange,
  type FreeItemData,
  type GroupData,
  type NodeEditData,
  type ServiceData,
} from "@/lib/budget/rules";

/**
 * The writes of a budget version's nodes (Orçamentos 7c-2, plan D4 and D6): one transaction each, through the company's
 * tenantDb. The draft's version goes up first (else not_found, no_draft or conflict); a check that fails after that
 * throws, so the transaction and the version roll back. Then every node's money is recomputed from the STORED unit
 * costs (plan D1) and the changed rows go in one statement.
 */

export type NodeError = "not_found" | "no_draft" | "conflict" | "invalid" | "too_deep" | "too_many" | "not_in_table" | "too_large";
export type NodeResult = { ok: true; version: number } | { ok: false; error: NodeError };

/** The new unit cost of each repriced line, by node id (plan 7c-3a, D5): null is "sem custo". */
export type Repriced = ReadonlyMap<string, Dec | null>;

/** A check that failed after the version went up: thrown, so the transaction rolls it back. */
export class NodeRefused extends Error {
  constructor(readonly code: NodeError) {
    super(code);
    this.name = "NodeRefused";
  }
}

/** The one-statement write touched a different number of rows than it was given (plan P4): roll back. */
export class BudgetWriteMismatch extends Error {
  constructor(sent: number, written: number) {
    super(`budget nodes: sent ${sent}, written ${written}`);
    this.name = "BudgetWriteMismatch";
  }
}

/** The transaction limits of every write that recomputes the version (the nodes and the header's BDI and taxes): at
 *  the cap a recompute reads and rewrites 5,000 rows, which over the trip to the production database can take longer
 *  than Prisma's default 5 s (the auditor's A1; the 7c-2 measure times it). */
export const NODE_TX = { maxWait: 5_000, timeout: 20_000 } as const;

export type NodeTx = Pick<Prisma.TransactionClient, "$executeRaw"> &
  Pick<TenantDb, "budgetVersion" | "budgetNode" | "sinapiItem" | "sinapiRecipeLine" | "sinapiPrice" | "budgetInputPrice">;
export type Draft = { id: string; bdi: Dec; tax: Dec; tableId: string; month: Date };
type MoneyRow = { id: string; unitCost: Dec | null; noCost: boolean; unitPrice: Dec | null; totalCost: Dec; totalPrice: Dec };

/**
 * One write of a draft: the version goes up first, the write runs, and the version's money is recomputed, all in one
 * transaction. A write may return new unit costs (an adjusted input, plan 7c-3a): the recompute takes them in place of
 * the stored ones and writes them in the same statement.
 */
export async function inDraft(
  organizationId: string,
  versionId: string,
  expectedVersion: number,
  write: (tx: NodeTx, draft: Draft) => Promise<Repriced | void>,
): Promise<NodeResult> {
  try {
    return await tenantDb(organizationId).$transaction(async (tx) => {
      const moved = await tx.budgetVersion.updateMany({
        where: { id: versionId, status: "DRAFT", version: expectedVersion },
        data: { version: { increment: 1 } },
      });
      if (moved.count !== 1) {
        const found = await tx.budgetVersion.findFirst({ where: { id: versionId }, select: { status: true } });
        const error: NodeError = !found ? "not_found" : found.status !== "DRAFT" ? "no_draft" : "conflict";
        return { ok: false as const, error };
      }
      const v = await tx.budgetVersion.findFirst({
        where: { id: versionId },
        select: { bdi: true, tax: true, sinapiTableId: true, sinapiTable: { select: { month: true } } },
      });
      if (!v) throw new NodeRefused("not_found");
      const draft: Draft = { id: versionId, bdi: toD(v.bdi), tax: toD(v.tax), tableId: v.sinapiTableId, month: v.sinapiTable.month };
      const repriced = await write(tx, draft);
      await recompute(tx, organizationId, draft, repriced ?? undefined);
      return { ok: true as const, version: expectedVersion + 1 };
    }, NODE_TX);
  } catch (error) {
    if (error instanceof NodeRefused) return { ok: false, error: error.code };
    if (error instanceof TooLarge) return { ok: false, error: "too_large" };
    throw error;
  }
}

/** A group of THIS version (plan P7): a node of another version or company, or a service, is not_found. */
async function groupOf(tx: NodeTx, versionId: string, id: string) {
  const parent = await tx.budgetNode.findFirst({ where: { id, versionId, kind: "GROUP" }, select: { id: true, depth: true } });
  if (!parent) throw new NodeRefused("not_found");
  return parent;
}

/** The next position among the siblings, after the 5,000 cap (spec §3), counted inside the transaction. */
async function place(tx: NodeTx, versionId: string, parentId: string | null): Promise<number> {
  if ((await tx.budgetNode.count({ where: { versionId } })) >= BUDGET_MAX_NODES) throw new NodeRefused("too_many");
  const last = await tx.budgetNode.findFirst({
    where: { versionId, parentId },
    orderBy: { position: "desc" },
    select: { position: true },
  });
  return (last?.position ?? 0) + 1;
}

export async function addGroup(organizationId: string, versionId: string, expectedVersion: number, data: GroupData) {
  return inDraft(organizationId, versionId, expectedVersion, async (tx, d) => {
    const depth = data.parentId ? (await groupOf(tx, d.id, data.parentId)).depth + 1 : 1;
    if (depth > BUDGET_GROUP_MAX_DEPTH) throw new NodeRefused("too_deep");
    const position = await place(tx, d.id, data.parentId);
    await tx.budgetNode.create({
      data: { organizationId, versionId: d.id, parentId: data.parentId, position, depth, kind: "GROUP", name: data.name },
    });
  });
}

/** A SINAPI service: the name, the unit and the unit cost come from the month's catalog and the version's table, never
 *  from the client (plan P7); the recipe engine runs here and only here (plan D1). */
export async function addService(organizationId: string, versionId: string, expectedVersion: number, data: ServiceData) {
  return inDraft(organizationId, versionId, expectedVersion, async (tx, d) => {
    const parent = await groupOf(tx, d.id, data.parentId);
    const depth = parent.depth + 1;
    if (depth > BUDGET_SERVICE_MAX_DEPTH) throw new NodeRefused("too_deep");
    const item = await tx.sinapiItem.findFirst({
      where: { month: d.month, kind: data.kind, code: data.code },
      select: { description: true, unit: true },
    });
    if (!item) throw new NodeRefused("not_in_table");
    const book = await priceBookFor(tx, { versionId: d.id, tableId: d.tableId, month: d.month }, data);
    const cost = data.kind === "INPUT" ? inputCost(book, data.code) : compositionCost(book, data.code);
    const unitCost = cost === null ? null : money(cost);
    // Checked before the create (P6; the auditor's B6): past Decimal(14,2), the insert itself would fail with 22003.
    if (unitCost !== null && !fits(unitCost, MAX_UNIT)) throw new TooLarge();
    const position = await place(tx, d.id, parent.id);
    await tx.budgetNode.create({
      data: {
        organizationId,
        versionId: d.id,
        parentId: parent.id,
        position,
        depth,
        kind: data.kind,
        code: data.code,
        name: item.description,
        unit: item.unit,
        quantity: data.quantity,
        unitCost: unitCost === null ? null : unitCost.toFixed(2),
        noCost: unitCost === null,
      },
    });
  });
}

export async function addFreeItem(organizationId: string, versionId: string, expectedVersion: number, data: FreeItemData) {
  return inDraft(organizationId, versionId, expectedVersion, async (tx, d) => {
    const parent = await groupOf(tx, d.id, data.parentId);
    const depth = parent.depth + 1;
    if (depth > BUDGET_SERVICE_MAX_DEPTH) throw new NodeRefused("too_deep");
    const position = await place(tx, d.id, parent.id);
    await tx.budgetNode.create({
      data: {
        organizationId,
        versionId: d.id,
        parentId: parent.id,
        position,
        depth,
        kind: "FREE",
        name: data.name,
        unit: data.unit,
        quantity: data.quantity,
        unitCost: data.unitCost,
      },
    });
  });
}

/** The fields each kind takes: a group's name (up to 160); a SINAPI line's quantity (its name, unit and cost are the
 *  table's photo); a free item's name, unit, cost and quantity. */
const EDITABLE = {
  GROUP: ["name"],
  COMPOSITION: ["quantity"],
  INPUT: ["quantity"],
  FREE: ["name", "unit", "unitCost", "quantity"],
} as const;

export async function updateNode(
  organizationId: string,
  versionId: string,
  expectedVersion: number,
  nodeId: string,
  edit: NodeEditData,
) {
  return inDraft(organizationId, versionId, expectedVersion, async (tx, d) => {
    const node = await tx.budgetNode.findFirst({ where: { id: nodeId, versionId: d.id }, select: { kind: true } });
    if (!node) throw new NodeRefused("not_found");
    const given = Object.entries(edit).filter(([, value]) => value !== undefined);
    const allowed: readonly string[] = EDITABLE[node.kind];
    if (given.some(([key]) => !allowed.includes(key))) throw new NodeRefused("invalid");
    if (node.kind === "GROUP" && edit.name !== undefined && edit.name.length > 160) throw new NodeRefused("invalid");
    const done = await tx.budgetNode.updateMany({ where: { id: nodeId, versionId: d.id }, data: Object.fromEntries(given) });
    if (done.count !== 1) throw new NodeRefused("not_found");
  });
}

/** Up or down among the siblings: the two positions swap, in this transaction (plan D4). At the edge, nothing moves. */
export async function moveNode(
  organizationId: string,
  versionId: string,
  expectedVersion: number,
  nodeId: string,
  direction: "up" | "down",
) {
  return inDraft(organizationId, versionId, expectedVersion, async (tx, d) => {
    const node = await tx.budgetNode.findFirst({
      where: { id: nodeId, versionId: d.id },
      select: { id: true, parentId: true, position: true },
    });
    if (!node) throw new NodeRefused("not_found");
    const neighbor = await tx.budgetNode.findFirst({
      where: {
        versionId: d.id,
        parentId: node.parentId,
        position: direction === "up" ? { lt: node.position } : { gt: node.position },
      },
      orderBy: { position: direction === "up" ? "desc" : "asc" },
      select: { id: true, position: true },
    });
    if (!neighbor) return;
    const a = await tx.budgetNode.updateMany({ where: { id: node.id, versionId: d.id }, data: { position: neighbor.position } });
    const b = await tx.budgetNode.updateMany({ where: { id: neighbor.id, versionId: d.id }, data: { position: node.position } });
    if (a.count !== 1 || b.count !== 1) throw new NodeRefused("not_found");
  });
}

/** Deletes a node of this version; a group takes its children with it (onDelete: Cascade). */
export async function deleteNode(organizationId: string, versionId: string, expectedVersion: number, nodeId: string) {
  return inDraft(organizationId, versionId, expectedVersion, async (tx, d) => {
    const gone = await tx.budgetNode.deleteMany({ where: { id: nodeId, versionId: d.id } });
    if (gone.count !== 1) throw new NodeRefused("not_found");
  });
}

const sameMoney = (a: { toString(): string } | null, b: Dec | null) => (a === null || b === null ? a === b : toD(a).eq(b));

/**
 * Every node's money from the stored unit costs and quantities (plan D1: never the SINAPI table), the rows that
 * changed in one statement and the version's totals. Runs in the transaction of each write and of the header (the
 * BDI and the taxes). Throws TooLarge when a value does not fit its column (plan D5).
 */
export async function recompute(
  tx: NodeTx,
  organizationId: string,
  draft: { id: string; bdi: Dec; tax: Dec },
  repriced?: Repriced,
): Promise<void> {
  const nodes = await tx.budgetNode.findMany({
    where: { versionId: draft.id },
    select: {
      id: true,
      parentId: true,
      kind: true,
      quantity: true,
      unitCost: true,
      noCost: true,
      notFound: true,
      unitPrice: true,
      totalCost: true,
      totalPrice: true,
    },
  });
  // A repriced line takes its new cost (plan 7c-3a, D5); every other one keeps the stored cost (plan 7c-2, D1).
  const costOf = (n: (typeof nodes)[number]): Dec | null =>
    repriced?.has(n.id) ? (repriced.get(n.id) ?? null) : n.unitCost === null ? null : toD(n.unitCost);
  const r = rollUp(
    nodes.map((n) => ({
      id: n.id,
      parentId: n.parentId,
      kind: n.kind,
      quantity: n.quantity === null ? null : toD(n.quantity),
      unitCost: costOf(n),
    })),
    draft.bdi,
    draft.tax,
  );
  const changed: MoneyRow[] = [];
  for (const n of nodes) {
    const m = r.byId.get(n.id);
    if (!m) continue;
    const unitCost = costOf(n);
    // A line "não encontrado" (the month change, plan 7c-3b-2, D6) has no cost, but it is not "sem custo".
    const noCost = repriced?.has(n.id) ? unitCost === null && !n.notFound : n.noCost;
    const same =
      sameMoney(n.unitCost, unitCost) &&
      n.noCost === noCost &&
      sameMoney(n.unitPrice, m.unitPrice) &&
      sameMoney(n.totalCost, m.totalCost) &&
      sameMoney(n.totalPrice, m.totalPrice);
    if (!same) {
      changed.push({ id: n.id, unitCost, noCost, unitPrice: m.unitPrice, totalCost: m.totalCost, totalPrice: m.totalPrice });
    }
  }
  await writeNodeMoney(tx, organizationId, draft.id, changed);
  const totals = await tx.budgetVersion.updateMany({
    where: { id: draft.id },
    data: { totalCost: r.totalCost.toFixed(2), totalPrice: r.totalPrice.toFixed(2) },
  });
  if (totals.count !== 1) throw new NodeRefused("not_found");
}

/**
 * The changed rows of a recompute in ONE statement (plan P4: 5,000 updateMany would be 5,000 round trips to the
 * database). SQL by hand (guia 03, the exceptions list): the company, the version and the ids in the WHERE; the number
 * of rows written must be the number sent, else BudgetWriteMismatch and the transaction rolls back. The money is
 * computed in JS (decimal.js): the SQL only writes it. With an adjusted input, the repriced lines' unit cost and "sem
 * custo" go in the same statement (plan 7c-3a, D5).
 */
export async function writeNodeMoney(
  tx: Pick<Prisma.TransactionClient, "$executeRaw">,
  organizationId: string,
  versionId: string,
  rows: readonly MoneyRow[],
): Promise<void> {
  if (rows.length === 0) return;
  const ids = rows.map((r) => r.id);
  const written = await tx.$executeRaw`
    UPDATE "budget_nodes" AS n
       SET "unitCost" = v.unit_cost, "noCost" = v.no_cost, "unitPrice" = v.unit_price,
           "totalCost" = v.total_cost, "totalPrice" = v.total_price, "updatedAt" = now()
      FROM unnest(${ids}::text[], ${rows.map((r) => (r.unitCost === null ? null : r.unitCost.toFixed(2)))}::numeric[],
                  ${rows.map((r) => r.noCost)}::boolean[],
                  ${rows.map((r) => (r.unitPrice === null ? null : r.unitPrice.toFixed(2)))}::numeric[],
                  ${rows.map((r) => r.totalCost.toFixed(2))}::numeric[], ${rows.map((r) => r.totalPrice.toFixed(2))}::numeric[])
           AS v(id, unit_cost, no_cost, unit_price, total_cost, total_price)
     WHERE n."id" = v.id AND n."organizationId" = ${organizationId} AND n."versionId" = ${versionId}
       AND n."id" = ANY(${ids}::text[])`;
  if (written !== rows.length) throw new BudgetWriteMismatch(rows.length, written);
}

/**
 * The name, unit and "não encontrado" of a month change in ONE statement (plan 7c-3b-2, D4; guia 03, the exceptions
 * list): the company, the version and the SINAPI kinds in the WHERE; the rows written must be the rows sent, else
 * BudgetWriteMismatch and the transaction rolls back.
 */
export async function writeNodeCatalog(
  tx: Pick<Prisma.TransactionClient, "$executeRaw">,
  organizationId: string,
  versionId: string,
  rows: readonly CatalogChange[],
): Promise<void> {
  if (rows.length === 0) return;
  const written = await tx.$executeRaw`
    UPDATE "budget_nodes" AS n
       SET "name" = u.name, "unit" = u.unit, "notFound" = u.not_found, "updatedAt" = now()
      FROM unnest(${rows.map((r) => r.id)}::text[], ${rows.map((r) => r.name)}::text[],
                  ${rows.map((r) => r.unit)}::text[], ${rows.map((r) => r.notFound)}::boolean[])
           AS u(id, name, unit, not_found)
     WHERE n."organizationId" = ${organizationId} AND n."versionId" = ${versionId} AND n."id" = u.id
       AND n."kind" IN ('COMPOSITION', 'INPUT')`;
  if (written !== rows.length) throw new BudgetWriteMismatch(rows.length, written);
}
