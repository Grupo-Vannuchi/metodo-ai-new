"use server";

import { revalidatePath } from "next/cache";
import { getOrgContext, hasRole } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { approveVersion, changeTable, deleteBudget, deleteDraft, newVersion } from "@/lib/budget/versions";
import type { ApprovalBlockers, TableNotice } from "@/lib/budget/rules";

export type VersionActionResult =
  | { ok: true }
  | {
      ok: false;
      error:
        | "unauthorized"
        | "forbidden"
        | "invalid"
        | "not_found"
        | "has_draft"
        | "no_draft"
        | "conflict"
        | "approved"
        | "only_version"
        | "unknown";
    }
  | { ok: false; error: "blocked"; blockers: ApprovalBlockers };

const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 64;
const isVersion = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

/** The `orcamentos` screen with its module (guide 04: an action is callable by its id without loading the page). The
 *  role is resolved here: approving is OWNER/ADMIN (spec §1); the rest is for whoever has the screen. */
async function gate(): Promise<{ organizationId: string; userId: string; admin: boolean } | null> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "orcamentos")) return null;
  return { organizationId: ctx.organizationId, userId: ctx.userId, admin: hasRole(ctx.role, "ADMIN") };
}

async function run(
  budgetId: string,
  what: string,
  write: () => Promise<{ ok: true } | Exclude<VersionActionResult, { ok: true }>>,
): Promise<VersionActionResult> {
  try {
    const r = await write();
    if (r.ok || r.error === "conflict" || r.error === "blocked") {
      revalidatePath("/app/orcamentos");
      revalidatePath(`/app/orcamentos/${budgetId}`);
    }
    return r;
  } catch (error) {
    console.error(`[orcamentos] ${what} failed`, budgetId, error);
    return { ok: false, error: "unknown" };
  }
}

/** A new version, the copy of the last one (plan 7c-3b-1, D2): whoever has the screen. */
export async function newVersionAction(budgetId: unknown): Promise<VersionActionResult> {
  const g = await gate();
  if (!g) return { ok: false, error: "unauthorized" };
  if (!isId(budgetId)) return { ok: false, error: "not_found" };
  return run(budgetId, "new version", async () => {
    const r = await newVersion(g.organizationId, g.userId, budgetId);
    return r.ok ? { ok: true } : r;
  });
}

/** Approves the draft (D3): OWNER/ADMIN only, checked here and never from the client (A7). */
export async function approveVersionAction(budgetId: unknown, versionId: unknown, expectedVersion: unknown): Promise<VersionActionResult> {
  const g = await gate();
  if (!g) return { ok: false, error: "unauthorized" };
  if (!g.admin) return { ok: false, error: "forbidden" };
  if (!isId(budgetId) || !isId(versionId)) return { ok: false, error: "not_found" };
  if (!isVersion(expectedVersion)) return { ok: false, error: "invalid" };
  return run(budgetId, "approve", () => approveVersion(g.organizationId, g.userId, budgetId, versionId, expectedVersion));
}

/** Deletes the draft (D5): whoever has the screen (C3). */
export async function deleteDraftAction(budgetId: unknown, versionId: unknown, expectedVersion: unknown): Promise<VersionActionResult> {
  const g = await gate();
  if (!g) return { ok: false, error: "unauthorized" };
  if (!isId(budgetId) || !isId(versionId)) return { ok: false, error: "not_found" };
  if (!isVersion(expectedVersion)) return { ok: false, error: "invalid" };
  return run(budgetId, "delete draft", () => deleteDraft(g.organizationId, budgetId, versionId, expectedVersion));
}

/** Deletes a budget never approved (D6): whoever has the screen (C3). */
export async function deleteBudgetAction(budgetId: unknown): Promise<VersionActionResult> {
  const g = await gate();
  if (!g) return { ok: false, error: "unauthorized" };
  if (!isId(budgetId)) return { ok: false, error: "not_found" };
  return run(budgetId, "delete budget", () => deleteBudget(g.organizationId, budgetId));
}

export type ChangeTableActionResult =
  | { ok: true; created: boolean; number: number; notice: TableNotice }
  | {
      ok: false;
      error:
        | "unauthorized"
        | "invalid"
        | "not_found"
        | "has_draft"
        | "no_draft"
        | "conflict"
        | "same_table"
        | "table_not_found"
        | "too_large"
        | "unknown";
    };

/** "Atualizar para outro mês" (plan 7c-3b-2): whoever has the screen (E1). `expectedVersion` is the draft's version,
 *  or null when there is no draft (a new one is made from the last approved). */
export async function changeTableAction(budgetId: unknown, tableId: unknown, expectedVersion: unknown): Promise<ChangeTableActionResult> {
  const g = await gate();
  if (!g) return { ok: false, error: "unauthorized" };
  if (!isId(budgetId) || !isId(tableId)) return { ok: false, error: "not_found" };
  if (expectedVersion !== null && !isVersion(expectedVersion)) return { ok: false, error: "invalid" };
  try {
    const r = await changeTable(g.organizationId, g.userId, budgetId, tableId, expectedVersion);
    if (r.ok || r.error === "conflict") {
      revalidatePath("/app/orcamentos");
      revalidatePath(`/app/orcamentos/${budgetId}`);
    }
    if (!r.ok) return r;
    return { ok: true, created: r.created, number: r.number, notice: r.notice };
  } catch (error) {
    console.error("[orcamentos] change table failed", budgetId, error);
    return { ok: false, error: "unknown" };
  }
}
