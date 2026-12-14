"use server";

import { revalidatePath } from "next/cache";
import { getOrgContext, hasRole } from "@/lib/tenant";
import type { SessionRole } from "@/lib/session";
import { canUseScreen } from "@/lib/access";
import { createBudget, saveBudgetDefaults, updateBudgetHeader, type BudgetActor } from "@/lib/budget/budgets";
import {
  budgetDefaultsSchema,
  budgetHeaderSchema,
  newBudgetSchema,
  type BudgetDefaultsInput,
  type BudgetHeaderInput,
  type NewBudgetInput,
} from "@/lib/budget/rules";

export type BudgetCreateResult =
  | { ok: true; id: string }
  | { ok: false; error: "unauthorized" | "invalid" | "invalid_client" | "table_not_ready" | "unknown" };
export type BudgetHeaderResult =
  | { ok: true; version: number }
  | {
      ok: false;
      error: "unauthorized" | "invalid" | "invalid_client" | "not_found" | "no_draft" | "conflict" | "too_large" | "unknown";
    };
export type BudgetDefaultsResult =
  | { ok: true }
  | { ok: false; error: "unauthorized" | "forbidden" | "invalid" | "unknown" };

/** The `orcamentos` screen with its module (guide 04: an action is callable by its id without loading the page). The
 *  CRM links need the `crm` screen too, resolved here and never from the client (plan 7c-1, D5). */
async function budgetContext(): Promise<{ organizationId: string; role: SessionRole; actor: BudgetActor } | null> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "orcamentos")) return null;
  return {
    organizationId: ctx.organizationId,
    role: ctx.role,
    actor: { userId: ctx.userId, crm: canUseScreen(ctx, "crm") },
  };
}

const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 64;

/** Creates a budget (anyone with the screen: spec §1, "montar e editar um rascunho"). */
export async function createBudgetAction(input: NewBudgetInput): Promise<BudgetCreateResult> {
  const gate = await budgetContext();
  if (!gate) return { ok: false, error: "unauthorized" };
  const parsed = newBudgetSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  try {
    const r = await createBudget(gate.organizationId, gate.actor, parsed.data);
    if (!r.ok) return r;
    revalidatePath("/app/orcamentos");
    return { ok: true, id: r.id };
  } catch (error) {
    console.error("[orcamentos] create failed", error);
    return { ok: false, error: "unknown" };
  }
}

/** Edits the header of the open draft, on the version the screen loaded (`conflict` when someone saved before). */
export async function updateBudgetHeaderAction(
  budgetId: string,
  expectedVersion: number,
  input: BudgetHeaderInput,
): Promise<BudgetHeaderResult> {
  const gate = await budgetContext();
  if (!gate) return { ok: false, error: "unauthorized" };
  if (!isId(budgetId)) return { ok: false, error: "not_found" };
  const parsed = budgetHeaderSchema.safeParse(input);
  if (!parsed.success || !Number.isInteger(expectedVersion) || expectedVersion < 0) {
    return { ok: false, error: "invalid" };
  }
  try {
    const r = await updateBudgetHeader(gate.organizationId, gate.actor, budgetId, expectedVersion, parsed.data);
    if (r.ok) {
      revalidatePath("/app/orcamentos");
      revalidatePath(`/app/orcamentos/${budgetId}`);
    }
    return r;
  } catch (error) {
    console.error("[orcamentos] header failed", budgetId, error);
    return { ok: false, error: "unknown" };
  }
}

/** The company defaults: OWNER/ADMIN (spec §1). */
export async function saveBudgetDefaultsAction(input: BudgetDefaultsInput): Promise<BudgetDefaultsResult> {
  const gate = await budgetContext();
  if (!gate) return { ok: false, error: "unauthorized" };
  if (!hasRole(gate.role, "ADMIN")) return { ok: false, error: "forbidden" };
  const parsed = budgetDefaultsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  try {
    await saveBudgetDefaults(gate.organizationId, parsed.data);
    revalidatePath("/app/orcamentos");
    return { ok: true };
  } catch (error) {
    console.error("[orcamentos] defaults failed", error);
    return { ok: false, error: "unknown" };
  }
}
