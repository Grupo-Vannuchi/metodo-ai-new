"use server";

import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { getOrgContext, hasRole } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { tenantDb } from "@/lib/tenant-db";
import { approvalPolicySchema } from "@/lib/validations/purchase-approval";
import { supplyMembers } from "@/lib/queries/purchase-approvals";

export type PolicyResult =
  | { ok: true }
  | { ok: false; error: "unauthorized" | "forbidden" | "invalid" | "conflict" | "unknown" };

/**
 * Save the company's approval policy (etapa 3 §3). Everyone with the supplies screen sees it; only OWNER/ADMIN save.
 * Every chosen id must be a member with the supplies screen right now (`invalid` otherwise). One row per company:
 * findFirst + create/updateMany, never upsert; two first saves at once → the second hits the @unique → `conflict`.
 */
export async function savePurchaseApprovalPolicy(input: unknown): Promise<PolicyResult> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "supplies")) return { ok: false, error: "unauthorized" };
  if (!hasRole(ctx.role, "ADMIN")) return { ok: false, error: "forbidden" };
  const parsed = approvalPolicySchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const d = parsed.data;
  const org = ctx.organizationId;

  try {
    const eligible = new Set((await supplyMembers(org)).map((m) => m.userId));
    if (![...d.managerIds, ...d.directorIds].every((id) => eligible.has(id))) return { ok: false, error: "invalid" };
    const db = tenantDb(org);
    const data = { limit: d.limit, managerIds: d.managerIds, directorIds: d.directorIds, updatedById: ctx.userId };
    const current = await db.purchaseApprovalPolicy.findFirst({ select: { id: true } });
    if (current) await db.purchaseApprovalPolicy.updateMany({ where: { id: current.id }, data });
    else await db.purchaseApprovalPolicy.create({ data: { organizationId: org, ...data } });
    revalidatePath("/app/supplies/approvals");
    return { ok: true };
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return { ok: false, error: "conflict" };
    console.error("savePurchaseApprovalPolicy failed", e);
    return { ok: false, error: "unknown" };
  }
}
