import "server-only";
import { prisma } from "@/lib/prisma";
import { tenantDb } from "@/lib/tenant-db";
import { resolveAllowedScreens } from "@/lib/access";
import type { Screen } from "@/config/screens";
import { memberNames } from "@/lib/queries/obras";
import type { ApprovalMember, ApprovalPolicyRule } from "@/lib/supplies/approval";

export type SupplyMember = ApprovalMember & { name: string };

/**
 * The company's members WITH `screen`: OWNER and ADMIN always; a MEMBER by the access template, the same rule as
 * canUseScreen. The module is the caller's to check (ctx.modules: the same for every member). Membership is not in
 * TENANT_MODELS: raw prisma with the company explicit.
 */
export async function membersWithScreen(organizationId: string, screen: Screen): Promise<SupplyMember[]> {
  const rows = await prisma.membership.findMany({
    where: { organizationId },
    orderBy: { createdAt: "asc" },
    select: {
      role: true,
      accessTemplate: { select: { screens: true } },
      user: { select: { id: true, name: true } },
    },
  });
  return rows
    .filter((r) => resolveAllowedScreens(r.role, r.accessTemplate?.screens ?? null).includes(screen))
    .map((r) => ({ userId: r.user.id, name: r.user.name, role: r.role }));
}

/**
 * The members with the supplies screen: only these approve, are offered on the approvals screen and are told (etapa 3
 * §3).
 */
export function supplyMembers(organizationId: string): Promise<SupplyMember[]> {
  return membersWithScreen(organizationId, "supplies");
}

/** The company's policy, or null (then OWNER and ADMIN approve any value in one step). */
export async function getApprovalPolicy(organizationId: string): Promise<ApprovalPolicyRule | null> {
  const p = await tenantDb(organizationId).purchaseApprovalPolicy.findFirst({
    select: { limit: true, managerIds: true, directorIds: true },
  });
  return p ? { limit: Number(p.limit), managerIds: p.managerIds, directorIds: p.directorIds } : null;
}

/** The approvals screen: who can be picked, and the policy without the ids that are no longer eligible (§3). */
export async function approvalSettings(organizationId: string) {
  const [members, row] = await Promise.all([
    supplyMembers(organizationId),
    tenantDb(organizationId).purchaseApprovalPolicy.findFirst({
      select: { limit: true, managerIds: true, directorIds: true, updatedById: true, updatedAt: true },
    }),
  ]);
  const eligible = new Set(members.map((m) => m.userId));
  const names = row?.updatedById ? await memberNames(organizationId, [row.updatedById]) : new Map<string, string>();
  return {
    members,
    policy: row
      ? {
          limit: Number(row.limit),
          managerIds: row.managerIds.filter((id) => eligible.has(id)),
          directorIds: row.directorIds.filter((id) => eligible.has(id)),
          updatedAt: row.updatedAt,
          updatedByName: row.updatedById ? (names.get(row.updatedById) ?? null) : null,
        }
      : null,
  };
}

export type ApprovalSettings = Awaited<ReturnType<typeof approvalSettings>>;
