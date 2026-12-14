"use server";

import { revalidatePath } from "next/cache";
import { getOrgContext, hasRole } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { runSlice, type SliceOutcome } from "@/lib/sinapi/import";
import { removeSinapiTable } from "@/lib/sinapi/tables";

export type SinapiSliceResult = SliceOutcome | { status: "unauthorized" | "forbidden" | "unknown" };
export type SinapiDeleteResult =
  | { ok: true }
  | { ok: false; error: "unauthorized" | "forbidden" | "not_found" | "table_in_use" | "unknown" };

/** Screen first (guide 04), then the role: uploading, continuing and deleting are OWNER/ADMIN (spec §2). */
async function adminContext() {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "sinapi")) return { error: "unauthorized" as const };
  if (!hasRole(ctx.role, "ADMIN")) return { error: "forbidden" as const };
  return { ctx };
}

const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 64;

/** One slice of the company's import (`runSlice`, plan D7): the screen calls again while it says "reading" or
 *  "busy". An id of another company is "not_found" (tenantDb). */
export async function runSinapiSlice(importId: string): Promise<SinapiSliceResult> {
  const gate = await adminContext();
  if (!gate.ctx) return { status: gate.error };
  if (!isId(importId)) return { status: "not_found" };
  try {
    const outcome = await runSlice(gate.ctx.organizationId, importId);
    if (outcome.status === "ready" || outcome.status === "failed") revalidatePath("/app/sinapi");
    return outcome;
  } catch (error) {
    console.error("[sinapi] slice failed", importId, error);
    return { status: "unknown" };
  }
}

/** Deletes a ready table (spec §2; plan note b): its prices go with it, and the month's catalog and recipe when it was
 *  the month's last table. A table a budget prices from is refused (`table_in_use`, Orçamentos 7c-1). */
export async function deleteSinapiTable(tableId: string): Promise<SinapiDeleteResult> {
  const gate = await adminContext();
  if (!gate.ctx) return { ok: false, error: gate.error };
  if (!isId(tableId)) return { ok: false, error: "not_found" };
  try {
    const r = await removeSinapiTable(gate.ctx.organizationId, tableId);
    if (r === "not_found") return { ok: false, error: "not_found" };
    if (r === "in_use") return { ok: false, error: "table_in_use" };
    revalidatePath("/app/sinapi");
    return { ok: true };
  } catch (error) {
    console.error("[sinapi] delete failed", tableId, error);
    return { ok: false, error: "unknown" };
  }
}
