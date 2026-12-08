"use server";

import { revalidatePath } from "next/cache";
import { getOrgContext, hasRole } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { tenantDb } from "@/lib/tenant-db";
import { isMonth } from "@/lib/obras/dates";

export type GoalResult = { ok: true } | { ok: false; error: "unauthorized" | "forbidden" | "invalid" | "unknown" };

/** Set (or clear, with 0) a member's monthly target. Admins/owners only. */
export async function setGoal(input: {
  userId: string;
  month: string;
  targetValue: number;
}): Promise<GoalResult> {
  const ctx = await getOrgContext();
  // Goals live in the CRM (the menu shows them with the CRM screen; goals/page.tsx requires it).
  if (!ctx || !canUseScreen(ctx, "crm")) return { ok: false, error: "unauthorized" };
  if (!hasRole(ctx.role, "ADMIN")) return { ok: false, error: "forbidden" };

  const userId = (input.userId ?? "").trim();
  const month = (input.month ?? "").trim();
  const target = Number(input.targetValue);
  if (!userId || !isMonth(month) || !Number.isFinite(target) || target < 0) {
    return { ok: false, error: "invalid" };
  }

  try {
    const db = tenantDb(ctx.organizationId);
    // upsert isn't auto-scoped by tenantDb, so organizationId is passed explicitly.
    await db.goal.upsert({
      where: { organizationId_userId_month: { organizationId: ctx.organizationId, userId, month } },
      create: { organizationId: ctx.organizationId, userId, month, targetValue: target },
      update: { targetValue: target },
    });
    revalidatePath("/app/goals");
    return { ok: true };
  } catch (error) {
    console.error("setGoal failed", error);
    return { ok: false, error: "unknown" };
  }
}
