import "server-only";
import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { tenantDb, type TenantDb } from "@/lib/tenant-db";
import { approvalBlockers, isBlocked, type ApprovalBlockers } from "@/lib/budget/rules";
import { BudgetWriteMismatch, NODE_TX } from "@/lib/budget/nodes";

/**
 * A budget's versions (Orçamentos 7c-3b-1; spec §3, "Versões"): a new version copied from the last one, the approval,
 * deleting the draft and deleting a budget never approved. Each one is one transaction through the company's tenantDb
 * that first takes the budget's lock (plan D1): at most one draft per budget, and an approval and a deletion never
 * cross.
 */

export type VersionTx = Pick<Prisma.TransactionClient, "$executeRaw" | "$queryRaw"> &
  Pick<TenantDb, "budget" | "budgetVersion" | "budgetNode" | "budgetInputPrice">;

/** The budget's lock (plan D1; the 7c-1's B3): the budget is read through the company first, so the lock is never
 *  taken for another company's id (the auditor's A2). false when the budget is not this company's. */
async function lockBudget(tx: VersionTx, budgetId: string): Promise<boolean> {
  const budget = await tx.budget.findFirst({ where: { id: budgetId }, select: { id: true } });
  if (!budget) return false;
  await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${`budget_draft:${budgetId}`}))`;
  return true;
}

/** What a copy takes from its source version (the auditor's A1). */
export type SourceVersion = {
  id: string;
  budgetId: string;
  sinapiTableId: string;
  bdi: Prisma.Decimal;
  tax: Prisma.Decimal;
  totalCost: Prisma.Decimal;
  totalPrice: Prisma.Decimal;
};

/**
 * A new draft copied from `from` (plan D2): the version's table, BDI, taxes and totals in a DRAFT with version 0,
 * every line with a new id and its parent remapped, and the adjusted prices. The money is copied as it is: the same
 * table and the same adjustments give the same numbers (the 7c-3a's invariant). Runs in the caller's transaction,
 * under the budget's lock; exported for the month change (7c-3b-2).
 */
export async function copyVersion(
  tx: VersionTx,
  organizationId: string,
  userId: string,
  from: SourceVersion,
  number: number,
): Promise<string> {
  const created = await tx.budgetVersion.create({
    data: {
      organizationId,
      budgetId: from.budgetId,
      number,
      status: "DRAFT",
      version: 0,
      sinapiTableId: from.sinapiTableId,
      bdi: from.bdi,
      tax: from.tax,
      totalCost: from.totalCost,
      totalPrice: from.totalPrice,
      approvedById: null,
      approvedAt: null,
      createdById: userId,
    },
    select: { id: true },
  });
  await copyNodes(tx, organizationId, from.id, created.id);
  const prices = await tx.budgetInputPrice.findMany({
    where: { versionId: from.id },
    select: { code: true, price: true, updatedById: true },
  });
  if (prices.length > 0) {
    await tx.budgetInputPrice.createMany({
      data: prices.map((p) => ({ organizationId, versionId: created.id, code: p.code, price: p.price, updatedById: p.updatedById })),
    });
  }
  return created.id;
}

/**
 * Every line of a version into another, in ONE statement (plan D2; guia 03, the exceptions list): 5,000 creates would
 * be 5,000 round trips. The new ids are made here (randomUUID, like the SINAPI import's) and go with the old ones by
 * unnest, once for the id and once for the parent (a line's parent is a line of the same version). The company is in
 * the INSERT and in the WHERE, with the source version. The parent's foreign key is checked at the end of the
 * statement, so the order of the rows does not matter. The rows written must be the rows read, else
 * BudgetWriteMismatch and the transaction rolls back.
 */
async function copyNodes(tx: VersionTx, organizationId: string, fromId: string, toId: string): Promise<void> {
  const old = await tx.budgetNode.findMany({ where: { versionId: fromId }, select: { id: true } });
  if (old.length === 0) return;
  const oldIds = old.map((n) => n.id);
  const newIds = oldIds.map(() => randomUUID());
  const written = await tx.$executeRaw`
    INSERT INTO "budget_nodes" ("id", "organizationId", "versionId", "parentId", "position", "depth", "kind", "code",
                                "name", "unit", "quantity", "unitCost", "noCost", "notFound", "unitPrice",
                                "totalCost", "totalPrice", "createdAt", "updatedAt")
    SELECT m.new_id, ${organizationId}, ${toId}, p.new_id, n."position", n."depth", n."kind", n."code",
           n."name", n."unit", n."quantity", n."unitCost", n."noCost", n."notFound", n."unitPrice",
           n."totalCost", n."totalPrice", now(), now()
      FROM "budget_nodes" AS n
      JOIN unnest(${oldIds}::text[], ${newIds}::text[]) AS m(old_id, new_id) ON m.old_id = n."id"
      LEFT JOIN unnest(${oldIds}::text[], ${newIds}::text[]) AS p(old_id, new_id) ON p.old_id = n."parentId"
     WHERE n."organizationId" = ${organizationId} AND n."versionId" = ${fromId}`;
  if (written !== old.length) throw new BudgetWriteMismatch(old.length, written);
}

export type NewVersionResult = { ok: true; versionId: string; number: number } | { ok: false; error: "not_found" | "has_draft" };

/** A new version (plan D2): only without an open draft; the copy of the last version, numbered after it. */
export async function newVersion(organizationId: string, userId: string, budgetId: string): Promise<NewVersionResult> {
  return tenantDb(organizationId).$transaction(async (tx) => {
    if (!(await lockBudget(tx, budgetId))) return { ok: false as const, error: "not_found" as const };
    const versions = await tx.budgetVersion.findMany({
      where: { budgetId },
      orderBy: { number: "desc" },
      select: {
        id: true,
        budgetId: true,
        number: true,
        status: true,
        sinapiTableId: true,
        bdi: true,
        tax: true,
        totalCost: true,
        totalPrice: true,
      },
    });
    const last = versions[0];
    if (!last) return { ok: false as const, error: "not_found" as const };
    if (versions.some((v) => v.status === "DRAFT")) return { ok: false as const, error: "has_draft" as const };
    const number = last.number + 1;
    const versionId = await copyVersion(tx, organizationId, userId, last, number);
    return { ok: true as const, versionId, number };
  }, NODE_TX);
}

export type ApproveResult =
  | { ok: true }
  | { ok: false; error: "not_found" | "no_draft" | "conflict" }
  | { ok: false; error: "blocked"; blockers: ApprovalBlockers };

/**
 * Approves the draft (plan D3): under the lock, the version of this budget in draft and on the version the screen
 * loaded, no blocker (D4), then APPROVED with who and when. The role (OWNER/ADMIN) is the action's.
 */
export async function approveVersion(
  organizationId: string,
  userId: string,
  budgetId: string,
  versionId: string,
  expectedVersion: number,
): Promise<ApproveResult> {
  return tenantDb(organizationId).$transaction(async (tx) => {
    if (!(await lockBudget(tx, budgetId))) return { ok: false as const, error: "not_found" as const };
    const v = await tx.budgetVersion.findFirst({ where: { id: versionId, budgetId }, select: { status: true, version: true } });
    if (!v) return { ok: false as const, error: "not_found" as const };
    if (v.status !== "DRAFT") return { ok: false as const, error: "no_draft" as const };
    if (v.version !== expectedVersion) return { ok: false as const, error: "conflict" as const };
    const nodes = await tx.budgetNode.findMany({
      where: { versionId },
      select: { id: true, parentId: true, position: true, kind: true, name: true, unitCost: true, noCost: true, notFound: true },
    });
    const blockers = approvalBlockers(nodes.map((n) => ({ ...n, unitCost: n.unitCost === null ? null : n.unitCost.toFixed(2) })));
    if (isBlocked(blockers)) return { ok: false as const, error: "blocked" as const, blockers };
    const moved = await tx.budgetVersion.updateMany({
      where: { id: versionId, budgetId, status: "DRAFT", version: expectedVersion },
      data: { status: "APPROVED", approvedById: userId, approvedAt: new Date(), version: { increment: 1 } },
    });
    if (moved.count !== 1) return { ok: false as const, error: "conflict" as const };
    return { ok: true as const };
  }, NODE_TX);
}

/** Deletes the draft (plan D5): only when the budget has an approved version (else only_version: the screen offers to
 *  delete the budget), on the version the screen loaded. Its lines and adjustments go in cascade. */
export async function deleteDraft(
  organizationId: string,
  budgetId: string,
  versionId: string,
  expectedVersion: number,
): Promise<{ ok: true } | { ok: false; error: "not_found" | "no_draft" | "conflict" | "only_version" }> {
  return tenantDb(organizationId).$transaction(async (tx) => {
    if (!(await lockBudget(tx, budgetId))) return { ok: false as const, error: "not_found" as const };
    const v = await tx.budgetVersion.findFirst({ where: { id: versionId, budgetId }, select: { status: true } });
    if (!v) return { ok: false as const, error: "not_found" as const };
    if (v.status !== "DRAFT") return { ok: false as const, error: "no_draft" as const };
    if ((await tx.budgetVersion.count({ where: { budgetId, status: "APPROVED" } })) === 0) {
      return { ok: false as const, error: "only_version" as const };
    }
    const gone = await tx.budgetVersion.deleteMany({ where: { id: versionId, budgetId, status: "DRAFT", version: expectedVersion } });
    if (gone.count !== 1) return { ok: false as const, error: "conflict" as const };
    return { ok: true as const };
  }, NODE_TX);
}

/** Deletes a budget that never had an approved version (plan D6; the answer of 14/12), with its versions, lines and
 *  adjustments in cascade. Its number comes back only if it was the highest of the year (takeYearlyNumber). */
export async function deleteBudget(
  organizationId: string,
  budgetId: string,
): Promise<{ ok: true } | { ok: false; error: "not_found" | "approved" }> {
  return tenantDb(organizationId).$transaction(async (tx) => {
    if (!(await lockBudget(tx, budgetId))) return { ok: false as const, error: "not_found" as const };
    if ((await tx.budgetVersion.count({ where: { budgetId, status: "APPROVED" } })) > 0) {
      return { ok: false as const, error: "approved" as const };
    }
    const gone = await tx.budget.deleteMany({ where: { id: budgetId } });
    if (gone.count !== 1) return { ok: false as const, error: "not_found" as const };
    return { ok: true as const };
  }, NODE_TX);
}
